// 계정 서버 (Durable Object 하나): 가입 · 로그인(패스키/비밀번호) · 세션 · 동의 기록 · 연결 코드 주소록.
// 사용자 데이터(일정·돈·알림)는 여기 없다. 사용자마다 따로 있는 App DO 에 있다.

import { DurableObject } from "cloudflare:workers";
import { sha256hex, safeEqual, randomToken, hashSecret, verifySecret, b64u } from "./lib/crypto.js";
import { verifyRegistration, verifyAssertion } from "./lib/webauthn.js";
import { googleOn, googleMigrate, googleLinkOf, googlePublicRoute, googleSignedInRoute } from "./auth-google.js"; // 구글 로그인(꺼짐 스위치: GOOGLE_CLIENT_ID·SECRET)

export const TERMS_VERSION = "2026-12-07"; // [클로드1] L-9 AI 답 안내·신고·이용 제한(처리방침 2026-12-07 과 같이 재동의)
export const PRIVACY_VERSION = "2026-12-07"; // [클로드1] AI 답 신고(L-11) 추가(재동의). 이전 2026-12-06: 친구·구글 캘린더 쓰기·노션 쓰기/잔액
export const COOKIE = "atrium_sid";
const SESSION_MS = 30 * 86400000; // 30일 (마지막 사용 뒤 7일 동안 안 쓰면 끝)
const IDLE_MS = 7 * 86400000;
const WEAK = new Set(["password", "password1", "12345678", "123456789", "1234567890", "qwerty123", "qwertyui", "11111111", "00000000", "abcd1234", "iloveyou", "asdf1234"]);

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
class HttpError extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
const bad = (m) => new HttpError(400, m);
/** [클로드1] L-11 신고 이유(화면 public/app.js 의 REPORT_REASONS 와 같은 키) */
export const REPORT_REASONS = { harmful: "해롭거나 위험한 내용", hate: "혐오·차별·괴롭힘", sexual: "성적인 내용", false: "틀리거나 지어낸 정보", privacy: "개인정보가 드러남", other: "기타" };
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const shortUa = (ua) => {
  const s = String(ua || "");
  const os = /Android/.test(s) ? "안드로이드" : /iPhone|iPad/.test(s) ? "iOS" : /Mac OS X/.test(s) ? "Mac" : /Windows/.test(s) ? "Windows" : /Linux/.test(s) ? "Linux" : "기기";
  const br = /Edg\//.test(s) ? "Edge" : /SamsungBrowser/.test(s) ? "삼성 인터넷" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : /node|undici/i.test(s) ? "시험 도구" : "브라우저";
  return `${br} · ${os}`;
};

export class Auth extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env; this.sql = ctx.storage.sql;
    const q = (s) => this.sql.exec(s);
    q(`CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT UNIQUE, pw TEXT, created_at INTEGER NOT NULL,
       terms_ver TEXT, privacy_ver TEXT, consented_at INTEGER, age14 INTEGER NOT NULL DEFAULT 0)`);
    q(`CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, alg INTEGER NOT NULL, jwk TEXT NOT NULL, sign_count INTEGER NOT NULL DEFAULT 0,
       transports TEXT, name TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER)`);
    q("CREATE INDEX IF NOT EXISTS cred_user ON credentials(user_id)");
    q("CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, last_at INTEGER NOT NULL, ua TEXT)");
    q("CREATE INDEX IF NOT EXISTS sess_user ON sessions(user_id)");
    q("CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT, challenge TEXT NOT NULL, data TEXT, expires_at INTEGER NOT NULL)");
    q("CREATE TABLE IF NOT EXISTS consents(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL, version TEXT NOT NULL, ts INTEGER NOT NULL)");
    q("CREATE TABLE IF NOT EXISTS fails(key TEXT PRIMARY KEY, n INTEGER NOT NULL, first_at INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0)");
    q("CREATE TABLE IF NOT EXISTS connect_codes(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)");
    q("CREATE TABLE IF NOT EXISTS friend_codes(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)"); // parity:friends
    // [클로드1] L-11 AI 답 신고: 운영자가 보는 목록. 1년 지나면 지움, 탈퇴하면 그 사람 신고도 지움
    q(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, place TEXT NOT NULL, msg_id INTEGER NOT NULL, msg_ts INTEGER,
       agent_name TEXT, agent_kind TEXT, model TEXT, text TEXT NOT NULL, reason TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL,
       status TEXT NOT NULL DEFAULT 'open', action TEXT, handled_at INTEGER, UNIQUE(user_id, place, msg_id))`);
    googleMigrate(this.sql); // google_links(sub, user_id, email, created_at) — users 표는 그대로
  }

  // ---------- 잠금 ----------
  lockedFor(key) { const r = this.sql.exec("SELECT locked_until FROM fails WHERE key = ?", key).toArray()[0]; const left = r ? r.locked_until - Date.now() : 0; return left > 0 ? Math.ceil(left / 1000) : 0; }
  hit(key, max, windowMs, lockMs) {
    const now = Date.now(), r = this.sql.exec("SELECT n, first_at FROM fails WHERE key = ?", key).toArray()[0];
    let n = 1, first = now;
    if (r && now - r.first_at < windowMs) { n = r.n + 1; first = r.first_at; }
    const locked = n >= max ? now + lockMs : 0;
    this.sql.exec("INSERT INTO fails(key,n,first_at,locked_until) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n, first_at=excluded.first_at, locked_until=excluded.locked_until", key, locked ? 0 : n, locked ? now : first, locked);
    return !!locked;
  }
  guardLock(key, what) { const left = this.lockedFor(key); if (left) throw new HttpError(429, `${what}을(를) 여러 번 시도했어요. ${Math.ceil(left / 60)}분 뒤에 다시 해 주세요`); }

  // ---------- 사용자 ----------
  userRow(id) { return this.sql.exec("SELECT * FROM users WHERE id = ?", id).toArray()[0] || null; }
  shapeUser(u) {
    const passkeys = this.sql.exec("SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?", u.id).one().n;
    const g = googleLinkOf(this.sql, u.id);
    return { id: u.id, name: u.name, login: u.login, hasPassword: !!u.pw, passkeys, google: g ? { email: g.email, linkedAt: g.created_at } : null, createdAt: u.created_at,
      needsConsent: u.terms_ver !== TERMS_VERSION || u.privacy_ver !== PRIVACY_VERSION, termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION };
  }
  checkConsent(c) {
    if (!c || c.terms !== true || c.privacy !== true) throw bad("이용약관과 개인정보 처리방침에 동의해야 가입할 수 있어요");
    if (c.age14 !== true) throw bad("만 14세 이상만 가입할 수 있어요(만 14세 미만은 법정대리인 동의가 필요해요)");
  }
  newUserId() { for (;;) { const id = "u" + b64u(crypto.getRandomValues(new Uint8Array(8))).replace(/[-_]/g, "").toLowerCase().slice(0, 10); if (!this.userRow(id)) return id; } }
  createUser(id, name, consent, { login = null, pw = null } = {}) {
    const now = Date.now();
    this.sql.exec("INSERT INTO users(id,name,login,pw,created_at,terms_ver,privacy_ver,consented_at,age14) VALUES(?,?,?,?,?,?,?,?,1)", id, name, login, pw ? JSON.stringify(pw) : null, now, TERMS_VERSION, PRIVACY_VERSION, now);
    for (const [k, v] of [["terms", TERMS_VERSION], ["privacy", PRIVACY_VERSION], ["age14", "확인"]]) this.sql.exec("INSERT INTO consents(user_id,kind,version,ts) VALUES(?,?,?,?)", id, k, v, now);
  }
  validName(n) { const name = oneLine(n, 30); if (!name) throw bad("이름(별명)을 적어 주세요"); return name; }
  validLogin(l) { const login = String(l ?? "").trim().toLowerCase(); if (!/^[a-z0-9][a-z0-9_.-]{2,29}$/.test(login)) throw bad("아이디는 영문 소문자·숫자·_.- 3~30자예요"); return login; }
  validPassword(p, login = "") {
    const pw = String(p ?? "");
    if (pw.length < 8 || pw.length > 128) throw bad("비밀번호는 8자 이상이에요");
    if (WEAK.has(pw.toLowerCase()) || (login && pw.toLowerCase().includes(login))) throw bad("너무 쉬운 비밀번호예요. 다른 걸로 해 주세요");
    return pw;
  }
  signupOpen() { return this.env.SIGNUP !== "closed"; }
  signupGate(ip) {
    if (!this.signupOpen()) throw new HttpError(403, "지금은 가입을 받지 않아요");
    if (this.hit("signup:" + ip, 11, 3600000, 3600000)) throw new HttpError(429, "가입을 너무 많이 시도했어요. 1시간 뒤에 다시 해 주세요");
  }

  // ---------- 세션 ----------
  async newSession(userId, ua) {
    const sid = randomToken("", 32), now = Date.now();
    this.sql.exec("DELETE FROM sessions WHERE expires_at < ? OR last_at < ?", now, now - IDLE_MS);
    this.sql.exec("INSERT INTO sessions(hash,user_id,created_at,expires_at,last_at,ua) VALUES(?,?,?,?,?,?)", await sha256hex(sid), userId, now, now + SESSION_MS, now, shortUa(ua));
    return sid;
  }
  cookie(req, sid, maxAge) {
    const secure = new URL(req.url).protocol === "https:";
    return `${COOKIE}=${sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
  }
  async sessionFromCookie(cookieHeader) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]{20,})`).exec(cookieHeader || "");
    if (!m) return null;
    const hash = await sha256hex(m[1]), now = Date.now();
    const r = this.sql.exec("SELECT * FROM sessions WHERE hash = ?", hash).toArray()[0];
    if (!r || r.expires_at < now || now - r.last_at > IDLE_MS) return null;
    if (now - r.last_at > 60000) this.sql.exec("UPDATE sessions SET last_at = ? WHERE hash = ?", now, hash);
    const u = this.userRow(r.user_id);
    return u ? { hash, user: u } : null;
  }
  async signedIn(req, userId) {
    const sid = await this.newSession(userId, req.headers.get("user-agent"));
    return json({ ok: true, user: this.shapeUser(this.userRow(userId)) }, 200, { "set-cookie": this.cookie(req, sid, SESSION_MS / 1000) });
  }

  // ---------- 패스키 ----------
  rp(req) { const u = new URL(req.url); return { rpId: u.hostname, origin: u.origin }; }
  async newChallenge(kind, userId, data) {
    const id = randomToken("", 16), challenge = randomToken("", 32);
    this.sql.exec("DELETE FROM challenges WHERE expires_at < ?", Date.now());
    this.sql.exec("INSERT INTO challenges(id,kind,user_id,challenge,data,expires_at) VALUES(?,?,?,?,?,?)", id, kind, userId, challenge, data ? JSON.stringify(data) : null, Date.now() + 5 * 60000);
    return { id, challenge };
  }
  takeChallenge(id, kind) {
    const r = this.sql.exec("SELECT * FROM challenges WHERE id = ? AND kind = ?", String(id || ""), kind).toArray()[0];
    if (r) this.sql.exec("DELETE FROM challenges WHERE id = ?", r.id); // 한 번만
    if (!r || r.expires_at < Date.now()) throw bad("시간이 지났어요. 다시 해 주세요");
    return { ...r, data: r.data ? JSON.parse(r.data) : null };
  }
  regOptions(req, userId, name, challenge) {
    const exclude = this.sql.exec("SELECT id, transports FROM credentials WHERE user_id = ?", userId).toArray().map(c => ({ type: "public-key", id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined }));
    return { rp: { name: "Atrium", id: this.rp(req).rpId }, user: { id: b64u(new TextEncoder().encode(userId)), name, displayName: name }, challenge,
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], timeout: 120000, attestation: "none",
      authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "preferred" }, excludeCredentials: exclude };
  }
  async saveCredential(req, ch, cred, userId) {
    const v = await verifyRegistration(cred || {}, { challenge: ch.challenge, ...this.rp(req) }).catch(e => { throw bad(e.message); });
    if (this.sql.exec("SELECT 1 FROM credentials WHERE id = ?", v.credentialId).toArray()[0]) throw new HttpError(409, "이미 등록된 패스키예요");
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?", userId).one().n;
    const transports = Array.isArray(cred.transports) ? JSON.stringify(cred.transports.filter(t => typeof t === "string").slice(0, 6)) : null;
    this.sql.exec("INSERT INTO credentials(id,user_id,alg,jwk,sign_count,transports,name,created_at) VALUES(?,?,?,?,?,?,?,?)",
      v.credentialId, userId, v.alg, JSON.stringify(v.jwk), v.signCount, transports, `패스키 ${n + 1} · ${shortUa(req.headers.get("user-agent"))}`, Date.now());
  }

  // ---------- 요청 처리 ----------
  // ---------- [클로드1] L-11 AI 답 신고 ----------
  addReport(b) {
    const now = Date.now(), DAY = 86400000;
    this.pruneReports(now);
    const uid = String(b.userId || ""); if (!uid) throw bad("다시 로그인해 주세요");
    if (!REPORT_REASONS[b.reason]) throw bad("신고 이유를 골라 주세요");
    if (this.sql.exec("SELECT COUNT(*) AS n FROM reports WHERE user_id = ? AND created_at > ?", uid, now - DAY).one().n >= 30) throw new HttpError(429, "오늘은 신고를 너무 많이 했어요. 내일 다시 해 주세요");
    const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 500);
    const dup = this.sql.exec("SELECT id FROM reports WHERE user_id = ? AND place = ? AND msg_id = ?", uid, String(b.place), Number(b.msgId)).toArray()[0];
    if (dup) return { ok: true, id: dup.id, duplicate: true };
    this.sql.exec(`INSERT INTO reports(user_id,place,msg_id,msg_ts,agent_name,agent_kind,model,text,reason,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      uid, String(b.place), Number(b.msgId), Number(b.msgTs) || null, String(b.agentName || "").slice(0, 60), String(b.agentKind || "").slice(0, 20), String(b.model || "").slice(0, 120),
      String(b.text || "").slice(0, 4000), String(b.reason), note, now);
    return { ok: true, id: this.sql.exec("SELECT last_insert_rowid() AS id").one().id };
  }
  pruneReports(now = Date.now()) { this.sql.exec("DELETE FROM reports WHERE created_at < ?", now - 365 * 86400000); } /* [클로드1] 1년 보관 — 점검 #59: 신고가 새로 안 들어와도 운영자가 목록을 볼 때도 지움 */
  listReports(b) {
    this.pruneReports();
    const status = ["open", "done", "all"].includes(b?.status) ? b.status : "open";
    const rows = this.sql.exec(`SELECT * FROM reports ${status === "all" ? "" : "WHERE status = ?"} ORDER BY id DESC LIMIT 200`, ...(status === "all" ? [] : [status])).toArray();
    return { reports: rows.map(r => ({ id: r.id, user: r.user_id, place: r.place, msgId: r.msg_id, msgAt: r.msg_ts, agent: r.agent_name, kind: r.agent_kind, model: r.model, text: r.text,
      reason: r.reason, reasonText: REPORT_REASONS[r.reason] || r.reason, note: r.note, at: r.created_at, status: r.status, action: r.action, handledAt: r.handled_at })),
      open: this.sql.exec("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'").one().n };
  }
  resolveReport(b) {
    const id = Number(b?.id), action = String(b?.action || "").replace(/\s+/g, " ").trim().slice(0, 300);
    if (!Number.isSafeInteger(id) || !action) throw bad("id 와 action(한 일) 을 넣어 주세요");
    const n = this.sql.exec("UPDATE reports SET status = 'done', action = ?, handled_at = ? WHERE id = ?", action, Date.now(), id).rowsWritten;
    if (!n) throw new HttpError(404, "그 신고가 없어요");
    return { ok: true, id };
  }
  async fetch(req) {
    try { return await this.route(req); }
    catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      console.error("auth error", e && e.stack || e);
      return json({ error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요" }, 500);
    }
  }
  async route(req) {
    const url = new URL(req.url), p = url.pathname, M = req.method;
    const ip = req.headers.get("x-atrium-ip") || "local";
    let b = {};
    if (M !== "GET") { const t = await req.text(); if (t.length > 64 * 1024) throw new HttpError(413, "너무 커요"); if (t) { try { b = JSON.parse(t); } catch { throw bad("JSON 본문이 잘못됐어요"); } } }

    // ----- 워커만 부르는 내부 길 -----
    if (req.headers.get("x-atrium-internal") === "1") {
      if (p === "/internal/session") { const s = await this.sessionFromCookie(b.cookie); return s ? json({ userId: s.user.id, name: s.user.name }) : json({ error: "no" }, 401); }
      if (p === "/internal/connect/register") { this.sql.exec("DELETE FROM connect_codes WHERE expires_at < ?", Date.now()); this.sql.exec("INSERT OR REPLACE INTO connect_codes(hash,user_id,expires_at) VALUES(?,?,?)", b.hash, b.userId, b.expires); return json({ ok: true }); }
      if (p === "/internal/admin/users") { // 운영자 확인용: 비밀값(비밀번호 해시·세션·패스키 키) 없이 id·이름·가입 시각만
        const users = this.sql.exec("SELECT id, name, created_at, consented_at, (pw IS NOT NULL) AS hasPassword, (SELECT COUNT(*) FROM credentials c WHERE c.user_id = users.id) AS passkeys FROM users ORDER BY created_at").toArray()
          .map(u => ({ id: u.id, name: u.name, createdAt: u.created_at, consented: !!u.consented_at, hasPassword: !!u.hasPassword, passkeys: u.passkeys }));
        return json({ count: users.length, users });
      }
      if (p === "/internal/report/add") return json(this.addReport(b), 201); // [클로드1] L-11
      if (p === "/internal/admin/reports") return json(this.listReports(b));
      if (p === "/internal/admin/reports/resolve") return json(this.resolveReport(b));
      if (p === "/internal/connect/cancel") { this.sql.exec("DELETE FROM connect_codes WHERE hash = ? AND user_id = ?", b.hash, b.userId); return json({ ok: true }); }
      if (p === "/internal/connect/resolve") {
        this.guardLock("connect:" + ip, "연결 코드");
        const r = this.sql.exec("SELECT * FROM connect_codes WHERE hash = ?", String(b.hash || "")).toArray()[0];
        if (r) this.sql.exec("DELETE FROM connect_codes WHERE hash = ?", r.hash); // 한 번만
        if (!r || r.expires_at < Date.now()) { this.hit("connect:" + ip, 20, 600000, 900000); throw new HttpError(404, "없거나 시간이 지난 연결 코드예요. 주인에게 새 코드를 받아 주세요"); }
        return json({ userId: r.user_id });
      }
      // parity:friends — 친구 코드(24시간, 한 번만, 사람마다 하나). 틀리면 IP 잠금(연결 코드와 같은 규칙)
      if (p === "/internal/friend/register") { this.sql.exec("DELETE FROM friend_codes WHERE expires_at < ? OR user_id = ?", Date.now(), String(b.userId)); this.sql.exec("INSERT INTO friend_codes(hash,user_id,expires_at) VALUES(?,?,?)", String(b.hash), String(b.userId), Number(b.expires)); return json({ ok: true }); }
      if (p === "/internal/friend/resolve") {
        this.guardLock("friend:" + ip, "친구 코드");
        const r = this.sql.exec("SELECT * FROM friend_codes WHERE hash = ?", String(b.hash || "")).toArray()[0];
        if (r && r.user_id === String(b.self || "")) throw new HttpError(400, "내 친구 코드예요. 친구에게 보내 주세요"); // 내 코드는 쓰지 않고 남긴다
        if (r) this.sql.exec("DELETE FROM friend_codes WHERE hash = ?", r.hash);
        if (!r || r.expires_at < Date.now()) { this.hit("friend:" + ip, 20, 600000, 900000); throw new HttpError(404, "없거나 시간이 지난 친구 코드예요. 친구에게 새 코드를 받아 주세요"); }
        return json({ userId: r.user_id });
      }
      throw new HttpError(404, "없는 내부 경로");
    }

    // ----- 로그인 전 -----
    if (p === "/api/auth/session" && M === "GET") {
      const s = await this.sessionFromCookie(req.headers.get("cookie"));
      return json({ signedIn: !!s, user: s ? this.shapeUser(s.user) : null, signupOpen: this.signupOpen(), google: googleOn(this.env), termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION });
    }
    if (p === "/api/auth/signup/password" && M === "POST") {
      this.signupGate(ip); this.checkConsent(b.consent);
      const name = this.validName(b.name), login = this.validLogin(b.login), pw = this.validPassword(b.password, login);
      if (this.sql.exec("SELECT 1 FROM users WHERE login = ?", login).toArray()[0]) throw new HttpError(409, "이미 있는 아이디예요");
      const id = this.newUserId(), hashed = await hashSecret(pw);
      this.ctx.storage.transactionSync(() => this.createUser(id, name, b.consent, { login, pw: hashed }));
      const res = await this.signedIn(req, id);
      res.headers.set("x-atrium-new-user", JSON.stringify({ id, name, demo: b.demo !== false }));
      return res;
    }
    if (p === "/api/auth/signup/passkey/options" && M === "POST") {
      this.signupGate(ip); this.checkConsent(b.consent);
      const name = this.validName(b.name), id = this.newUserId();
      const ch = await this.newChallenge("signup", id, { name, demo: b.demo !== false });
      return json({ challengeId: ch.id, publicKey: this.regOptions(req, id, name, ch.challenge) });
    }
    if (p === "/api/auth/signup/passkey/finish" && M === "POST") {
      const ch = this.takeChallenge(b.challengeId, "signup");
      if (this.userRow(ch.user_id)) throw new HttpError(409, "이미 가입했어요");
      const v = await verifyRegistration(b.credential || {}, { challenge: ch.challenge, ...this.rp(req) }).catch(e => { throw bad(e.message); });
      this.ctx.storage.transactionSync(() => {
        this.createUser(ch.user_id, ch.data.name, { terms: true, privacy: true, age14: true });
        this.sql.exec("INSERT INTO credentials(id,user_id,alg,jwk,sign_count,transports,name,created_at) VALUES(?,?,?,?,?,?,?,?)",
          v.credentialId, ch.user_id, v.alg, JSON.stringify(v.jwk), v.signCount, Array.isArray(b.credential.transports) ? JSON.stringify(b.credential.transports.slice(0, 6)) : null, `패스키 1 · ${shortUa(req.headers.get("user-agent"))}`, Date.now());
      });
      const res = await this.signedIn(req, ch.user_id);
      res.headers.set("x-atrium-new-user", JSON.stringify({ id: ch.user_id, name: ch.data.name, demo: ch.data.demo }));
      return res;
    }
    if (p === "/api/auth/login/password" && M === "POST") {
      this.guardLock("login:" + ip, "로그인");
      const login = String(b.login ?? "").trim().toLowerCase();
      const u = this.sql.exec("SELECT * FROM users WHERE login = ?", login).toArray()[0];
      this.guardLock("loginuser:" + login, "이 아이디 로그인");
      const ok = u && u.pw && await verifySecret(String(b.password ?? ""), JSON.parse(u.pw));
      if (!ok) {
        const l1 = this.hit("login:" + ip, 10, 600000, 900000), l2 = this.hit("loginuser:" + login, 8, 600000, 900000);
        throw new HttpError(l1 || l2 ? 429 : 401, l1 || l2 ? "여러 번 틀려서 15분 동안 잠겼어요" : "아이디나 비밀번호가 맞지 않아요");
      }
      return this.signedIn(req, u.id);
    }
    if (p === "/api/auth/login/passkey/options" && M === "POST") {
      this.guardLock("login:" + ip, "로그인");
      const ch = await this.newChallenge("login", null, null);
      return json({ challengeId: ch.id, publicKey: { challenge: ch.challenge, rpId: this.rp(req).rpId, timeout: 120000, userVerification: "preferred", allowCredentials: [] } });
    }
    if (p === "/api/auth/login/passkey/finish" && M === "POST") {
      this.guardLock("login:" + ip, "로그인");
      const ch = this.takeChallenge(b.challengeId, "login"), c = b.credential || {};
      const cred = this.sql.exec("SELECT * FROM credentials WHERE id = ?", String(c.id || "")).toArray()[0];
      if (!cred) { this.hit("login:" + ip, 10, 600000, 900000); throw new HttpError(401, "이 기기의 패스키를 찾지 못했어요. 다른 방법으로 로그인해 주세요"); }
      let v;
      try { v = await verifyAssertion(c, cred, { challenge: ch.challenge, ...this.rp(req) }); }
      catch (e) { this.hit("login:" + ip, 10, 600000, 900000); throw new HttpError(401, e.message); }
      this.sql.exec("UPDATE credentials SET sign_count = ?, last_used = ? WHERE id = ?", v.signCount, Date.now(), cred.id);
      return this.signedIn(req, cred.user_id);
    }

    const gp = await googlePublicRoute(this, req, p, M, b, ip, HttpError); if (gp) return gp;

    // ----- 로그인 뒤 -----
    const s = await this.sessionFromCookie(req.headers.get("cookie"));
    if (p === "/api/auth/logout" && M === "POST") {
      if (s) this.sql.exec("DELETE FROM sessions WHERE hash = ?", s.hash);
      return json({ ok: true }, 200, { "set-cookie": this.cookie(req, "x", 0) });
    }
    if (!s) throw new HttpError(401, "다시 로그인해 주세요");
    const u = s.user;
    const gs = await googleSignedInRoute(this, req, p, M, u, HttpError); if (gs) return gs;
    if (p === "/api/auth/account" && M === "GET") {
      return json({ user: this.shapeUser(u),
        passkeys: this.sql.exec("SELECT id, name, created_at, last_used FROM credentials WHERE user_id = ? ORDER BY created_at", u.id).toArray().map(c => ({ id: c.id, name: c.name, createdAt: c.created_at, lastUsed: c.last_used })),
        sessions: this.sql.exec("SELECT hash, created_at, last_at, ua FROM sessions WHERE user_id = ? ORDER BY last_at DESC", u.id).toArray().map(x => ({ id: x.hash.slice(0, 12), createdAt: x.created_at, lastAt: x.last_at, ua: x.ua, current: x.hash === s.hash })),
        consents: this.sql.exec("SELECT kind, version, ts FROM consents WHERE user_id = ? ORDER BY id DESC LIMIT 20", u.id).toArray() });
    }
    if (p === "/api/auth/account" && M === "PATCH") { this.sql.exec("UPDATE users SET name = ? WHERE id = ?", this.validName(b.name), u.id); return json({ user: this.shapeUser(this.userRow(u.id)) }); }
    if (p === "/api/auth/consent" && M === "POST") {
      if (b.terms !== true || b.privacy !== true) throw bad("새 약관과 처리방침에 동의해 주세요");
      const now = Date.now();
      this.sql.exec("UPDATE users SET terms_ver = ?, privacy_ver = ?, consented_at = ? WHERE id = ?", TERMS_VERSION, PRIVACY_VERSION, now, u.id);
      for (const [k, v] of [["terms", TERMS_VERSION], ["privacy", PRIVACY_VERSION]]) this.sql.exec("INSERT INTO consents(user_id,kind,version,ts) VALUES(?,?,?,?)", u.id, k, v, now);
      return json({ user: this.shapeUser(this.userRow(u.id)) });
    }
    if (p === "/api/auth/passkeys/options" && M === "POST") {
      const ch = await this.newChallenge("add", u.id, null);
      return json({ challengeId: ch.id, publicKey: this.regOptions(req, u.id, u.name, ch.challenge) });
    }
    if (p === "/api/auth/passkeys/finish" && M === "POST") {
      const ch = this.takeChallenge(b.challengeId, "add");
      if (ch.user_id !== u.id) throw new HttpError(403, "다른 사람의 요청이에요");
      await this.saveCredential(req, ch, b.credential, u.id);
      return json({ ok: true }, 201);
    }
    let m;
    if ((m = p.match(/^\/api\/auth\/passkeys\/([A-Za-z0-9_-]+)$/)) && M === "DELETE") {
      const others = this.sql.exec("SELECT COUNT(*) AS n FROM credentials WHERE user_id = ? AND id != ?", u.id, m[1]).one().n;
      if (!others && !u.pw && !googleLinkOf(this.sql, u.id)) throw new HttpError(409, "마지막 로그인 방법이에요. 비밀번호를 먼저 만들거나 다른 패스키를 추가해 주세요");
      const r = this.sql.exec("DELETE FROM credentials WHERE id = ? AND user_id = ? RETURNING id", m[1], u.id).toArray();
      if (!r.length) throw new HttpError(404, "없는 패스키예요");
      return json({ ok: true });
    }
    if (p === "/api/auth/password" && M === "PUT") {
      if (u.pw && !(await verifySecret(String(b.current ?? ""), JSON.parse(u.pw)))) {
        if (this.hit("pwchange:" + u.id, 5, 600000, 900000)) throw new HttpError(429, "여러 번 틀려서 잠겼어요");
        throw new HttpError(403, "지금 비밀번호가 맞지 않아요");
      }
      const login = u.login || this.validLogin(b.login);
      if (!u.login && this.sql.exec("SELECT 1 FROM users WHERE login = ?", login).toArray()[0]) throw new HttpError(409, "이미 있는 아이디예요");
      const hashed = await hashSecret(this.validPassword(b.password, login));
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("UPDATE users SET login = ?, pw = ? WHERE id = ?", login, JSON.stringify(hashed), u.id);
        this.sql.exec("DELETE FROM sessions WHERE user_id = ? AND hash != ?", u.id, s.hash); // 다른 기기는 로그아웃
      });
      return json({ ok: true, user: this.shapeUser(this.userRow(u.id)) });
    }
    if (p === "/api/auth/sessions" && M === "DELETE") { const n = this.sql.exec("DELETE FROM sessions WHERE user_id = ? AND hash != ? RETURNING hash", u.id, s.hash).toArray().length; return json({ ok: true, removed: n }); }
    if ((m = p.match(/^\/api\/auth\/sessions\/([a-f0-9]{12})$/)) && M === "DELETE") {
      const n = this.sql.exec("DELETE FROM sessions WHERE user_id = ? AND substr(hash,1,12) = ? AND hash != ? RETURNING hash", u.id, m[1], s.hash).toArray().length;
      return json({ ok: true, removed: n });
    }
    if (p === "/api/auth/export" && M === "GET") {
      return json({ account: { id: u.id, name: u.name, login: u.login, createdAt: u.created_at, hasPassword: !!u.pw },
        passkeys: this.sql.exec("SELECT name, created_at, last_used FROM credentials WHERE user_id = ?", u.id).toArray(),
        sessions: this.sql.exec("SELECT created_at, last_at, ua FROM sessions WHERE user_id = ?", u.id).toArray(),
        consents: this.sql.exec("SELECT kind, version, ts FROM consents WHERE user_id = ?", u.id).toArray(),
        google: this.sql.exec("SELECT email, created_at FROM google_links WHERE user_id = ?", u.id).toArray() });
    }
    // 탈퇴: 워커가 사용자 데이터(App DO)를 먼저 지운 다음 부른다
    if (p === "/api/auth/delete" && M === "POST") {
      if (b.confirm !== "탈퇴") throw bad('확인을 위해 "탈퇴"라고 적어 주세요');
      this.ctx.storage.transactionSync(() => {
        for (const t of ["credentials", "sessions", "consents", "connect_codes", "friend_codes", "google_links", "reports"]) this.sql.exec(`DELETE FROM ${t} WHERE user_id = ?`, u.id);
        this.sql.exec("DELETE FROM challenges WHERE user_id = ?", u.id);
        this.sql.exec("DELETE FROM users WHERE id = ?", u.id);
      });
      return json({ ok: true, deleted: u.id }, 200, { "set-cookie": this.cookie(req, "x", 0) });
    }
    throw new HttpError(404, "없는 API 예요");
  }
}
