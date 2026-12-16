// 구글 로그인 (OAuth 2.0 Authorization Code + PKCE + state + nonce, 범위 openid email profile).
// 켜짐 조건: GOOGLE_CLIENT_ID 와 GOOGLE_CLIENT_SECRET 이 둘 다 있을 때만. 없으면 길이 없다(404), 세션 응답에 google:false.
// 비밀값(GOOGLE_CLIENT_SECRET)은 서버에서 토큰 엔드포인트로만 보낸다. 화면·로그·DB 에 남기지 않는다.
// 구글이 준 access_token·refresh_token 은 쓰지도 저장하지도 않는다. 남기는 것: google_links(sub, user_id, email, created_at) 하나.
//
// 흐름
//   GET  /api/auth/google/start              → state·PKCE·nonce 를 만들어 challenges 에 두고, state 를 짧은 쿠키(atrium_gst)에 묶어 구글로 302
//   POST /api/auth/google/link               → (로그인한 사람) 같은 준비를 하되 mode=link · user_id 를 묶고 { url } 을 돌려줌 (화면이 그 주소로 이동)
//   GET  /api/auth/google/callback           → 쿠키 state = 주소 state 확인 → 토큰 엔드포인트에서 code+verifier 로 id_token 받기 → iss·aud·exp·nonce·email_verified 확인
//        · link 모드: 그 사용자에 연결 → /#/settings/google 로
//        · 이미 연결된 구글 계정: 로그인(세션 쿠키) → / 로
//        · 처음 보는 구글 계정: SIGNUP=closed 면 거절, 아니면 임시 가입(10분, 쿠키 atrium_gsu) → /#/google-signup 에서 동의 3개 받기
//   GET  /api/auth/google/pending            → 임시 가입의 이메일·이름(화면 표시용)
//   POST /api/auth/google/signup             → { name, consent, demo } 로 가입 마무리 (기존 동의 확인·가입 제한 그대로)
//   DELETE /api/auth/google/link             → 연결 해제 (마지막 로그인 방법이면 거절)

import { randomToken, b64u, sha256hex } from "./lib/crypto.js";
import { validHookUrl } from "./webhook.js";

export const GOOGLE_AUTH_BASE = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const STATE_COOKIE = "atrium_gst", PENDING_COOKIE = "atrium_gsu";
const FLOW_MS = 10 * 60000;

export const googleOn = (env = {}) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

/** 설정: 콜백 주소는 GOOGLE_REDIRECT_URI, 없으면 <origin>/api/auth/google/callback. 바깥 주소는 webhook.js 규칙(https·사설 주소 막기)을 거친다 */
export function googleConfig(env, origin) {
  const authBase = env.GOOGLE_AUTH_BASE || GOOGLE_AUTH_BASE, tokenUrl = env.GOOGLE_TOKEN_URL || GOOGLE_TOKEN_URL;
  if (!validHookUrl(authBase, env) || !validHookUrl(tokenUrl, env)) throw new Error("구글 주소 설정이 잘못됐어요");
  return { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, redirectUri: env.GOOGLE_REDIRECT_URI || origin + "/api/auth/google/callback", authBase, tokenUrl };
}

export async function pkcePair() {
  const verifier = randomToken("", 48); // 64자 (43~128)
  const challenge = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return { verifier, challenge };
}

export function authUrl(cfg, { state, challenge, nonce }) {
  const u = new URL(cfg.authBase);
  for (const [k, v] of Object.entries({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", scope: "openid email profile",
    state, nonce, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account" })) u.searchParams.set(k, v);
  return u.toString();
}

/** JWT 가운데(payload)만 읽는다. id_token 은 토큰 엔드포인트에서 TLS 로 직접 받으므로 서명 대신 TLS 로 발급자를 확인한다(OIDC Core 3.1.3.7) */
export function decodeJwtPayload(jwt) {
  const parts = String(jwt || "").split(".");
  if (parts.length !== 3) throw new Error("id_token 모양이 달라요");
  let t = parts[1].replace(/-/g, "+").replace(/_/g, "/"); t += "=".repeat((4 - t.length % 4) % 4);
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t), c => c.charCodeAt(0))));
}

/** id_token 확인: iss · aud · exp · iat · nonce · email_verified · sub */
export function checkClaims(c, { clientId, nonce, now = Date.now() }) {
  if (!c || typeof c !== "object") throw new Error("id_token 이 없어요");
  if (!GOOGLE_ISSUERS.includes(c.iss)) throw new Error("발급자(iss)가 구글이 아니에요");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(clientId) || (Array.isArray(c.aud) && c.aud.length > 1 && c.azp !== clientId)) throw new Error("받는 쪽(aud)이 Atrium 이 아니에요");
  if (typeof c.exp !== "number" || c.exp * 1000 < now - 60000) throw new Error("id_token 시간이 지났어요");
  if (typeof c.iat === "number" && c.iat * 1000 > now + 5 * 60000) throw new Error("id_token 발급 시각이 이상해요");
  if (!nonce || c.nonce !== nonce) throw new Error("nonce 가 맞지 않아요");
  if (c.email_verified !== true && c.email_verified !== "true") throw new Error("구글에서 확인된 이메일이 아니에요");
  if (!/^[0-9A-Za-z_-]{1,255}$/.test(String(c.sub || ""))) throw new Error("구글 계정 id(sub)가 없어요");
  return { sub: String(c.sub), email: String(c.email || "").slice(0, 254), name: String(c.name || "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 30) };
}

/** code → id_token (client_secret 은 여기서만 쓴다) */
export async function exchangeCode(cfg, code, verifier) {
  const body = new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri });
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 8000);
  try {
    const r = await fetch(cfg.tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body, redirect: "manual", signal: ac.signal });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.id_token) throw new Error("구글에서 확인을 받지 못했어요");
    return decodeJwtPayload(d.id_token);
  } finally { clearTimeout(t); }
}

const readCookie = (req, name) => (new RegExp(`(?:^|;\\s*)${name}=([A-Za-z0-9_-]{16,})`).exec(req.headers.get("cookie") || "") || [])[1] || null;
// 구글에서 돌아오는 길(다른 사이트에서 온 최상위 이동)에도 보이도록 Lax. 경로를 좁히고 10분만.
const tmpCookie = (req, name, val, maxAge) => `${name}=${val}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${new URL(req.url).protocol === "https:" ? "; Secure" : ""}`;
const redirect = (to, cookies = []) => { const h = new Headers({ location: to, "cache-control": "no-store" }); for (const c of cookies) h.append("set-cookie", c); return new Response(null, { status: 302, headers: h }); };
const back = (req, hash, cookies = []) => redirect(new URL(req.url).origin + "/" + hash, cookies);

/** Auth DO 시작할 때 표 만들기 (users 표는 건드리지 않는다) */
export function googleMigrate(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS google_links(sub TEXT PRIMARY KEY, user_id TEXT NOT NULL, email TEXT, created_at INTEGER NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS google_links_user ON google_links(user_id)");
}
export const googleLinkOf = (sql, userId) => sql.exec("SELECT sub, email, created_at FROM google_links WHERE user_id = ?", userId).toArray()[0] || null;

/**
 * 로그인 전 구글 길 (/api/auth/google/start · callback · pending · signup). 처리 안 하면 null.
 * auth = Auth DO (this): sql, env, newChallenge, takeChallenge, signedIn, signupGate, checkConsent, validName, createUser, newUserId, userRow, hit, guardLock, cookie
 */
export async function googlePublicRoute(auth, req, p, M, b, ip, HttpError) {
  if (!p.startsWith("/api/auth/google/")) return null;
  const on = googleOn(auth.env);
  if (p === "/api/auth/google/start" && M === "GET") {
    if (!on) throw new HttpError(404, "없는 API 예요");
    if (auth.lockedFor("login:" + ip)) return back(req, "#/login?google=locked");
    const { url, state } = await begin(auth, req, "login", null);
    return redirect(url, [tmpCookie(req, STATE_COOKIE, state, FLOW_MS / 1000)]);
  }
  if (p === "/api/auth/google/callback" && M === "GET") {
    if (!on) throw new HttpError(404, "없는 API 예요");
    return callback(auth, req, ip);
  }
  if (p === "/api/auth/google/pending" && M === "GET") {
    const pend = pending(auth, req, false);
    if (!pend) throw new HttpError(404, "구글 가입 대기가 없어요. 처음부터 다시 해 주세요");
    return Response.json({ email: pend.data.email, name: pend.data.name, signupOpen: auth.signupOpen() }, { headers: { "cache-control": "no-store" } });
  }
  if (p === "/api/auth/google/signup" && M === "POST") {
    if (!on) throw new HttpError(404, "없는 API 예요");
    auth.checkConsent(b.consent);
    const name = auth.validName(b.name);
    const pend = pending(auth, req, true);
    if (!pend) throw new HttpError(400, "시간이 지났어요. 구글로 계속하기를 다시 눌러 주세요");
    auth.signupGate(ip);
    const { sub, email } = pend.data;
    if (auth.sql.exec("SELECT 1 FROM google_links WHERE sub = ?", sub).toArray()[0]) throw new HttpError(409, "이미 가입한 구글 계정이에요. 로그인해 주세요");
    const id = auth.newUserId();
    auth.ctx.storage.transactionSync(() => {
      auth.createUser(id, name, b.consent);
      auth.sql.exec("INSERT INTO google_links(sub,user_id,email,created_at) VALUES(?,?,?,?)", sub, id, email, Date.now());
    });
    const res = await auth.signedIn(req, id);
    res.headers.set("x-atrium-new-user", JSON.stringify({ id, name, demo: b.demo !== false }));
    res.headers.append("set-cookie", tmpCookie(req, PENDING_COOKIE, "x", 0));
    return res;
  }
  return null;
}

/** 로그인 뒤 구글 길 (연결·해제). u = 사용자 행, s = 세션 */
export async function googleSignedInRoute(auth, req, p, M, u, HttpError) {
  if (p !== "/api/auth/google/link") return null;
  if (M === "POST") {
    if (!googleOn(auth.env)) throw new HttpError(404, "구글 로그인이 꺼져 있어요");
    if (googleLinkOf(auth.sql, u.id)) throw new HttpError(409, "이미 구글 계정이 연결돼 있어요");
    const { url, state } = await begin(auth, req, "link", u.id);
    return new Response(JSON.stringify({ url }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": tmpCookie(req, STATE_COOKIE, state, FLOW_MS / 1000) } });
  }
  if (M === "DELETE") {
    const link = googleLinkOf(auth.sql, u.id);
    if (!link) throw new HttpError(404, "연결된 구글 계정이 없어요");
    const passkeys = auth.sql.exec("SELECT COUNT(*) AS n FROM credentials WHERE user_id = ?", u.id).one().n;
    if (!u.pw && !passkeys) throw new HttpError(409, "마지막 로그인 방법이에요. 패스키나 비밀번호를 먼저 만들어 주세요");
    auth.sql.exec("DELETE FROM google_links WHERE user_id = ?", u.id);
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  }
  return null;
}

async function begin(auth, req, mode, userId) {
  const cfg = googleConfig(auth.env, new URL(req.url).origin);
  const { verifier, challenge } = await pkcePair(), nonce = randomToken("", 16);
  const ch = await auth.newChallenge("google", userId, { mode, verifier, nonce });
  auth.sql.exec("UPDATE challenges SET expires_at = ? WHERE id = ?", Date.now() + FLOW_MS, ch.id);
  return { url: authUrl(cfg, { state: ch.id, challenge, nonce }), state: ch.id };
}

function pending(auth, req, take) {
  const id = readCookie(req, PENDING_COOKIE);
  if (!id) return null;
  const r = auth.sql.exec("SELECT * FROM challenges WHERE id = ? AND kind = 'gsignup'", id).toArray()[0];
  if (!r || r.expires_at < Date.now()) return null;
  if (take) auth.sql.exec("DELETE FROM challenges WHERE id = ?", r.id); // 한 번만
  return { ...r, data: JSON.parse(r.data) };
}

async function callback(auth, req, ip) {
  const url = new URL(req.url), q = url.searchParams;
  const clear = tmpCookie(req, STATE_COOKIE, "x", 0);
  const fail = (why, mode = "login") => back(req, (mode === "link" ? "#/settings/google?google=" : "#/login?google=") + why, [clear]);
  const state = q.get("state") || "";
  // 로그인 CSRF 막기: 주소의 state 가 이 브라우저 쿠키의 state 와 같아야 한다
  const cookieState = readCookie(req, STATE_COOKIE);
  if (!cookieState || !state || cookieState !== state) return fail("state");
  let ch;
  try { ch = auth.takeChallenge(state, "google"); } catch { return fail("expired"); }
  const mode = ch.data.mode;
  if (q.get("error")) return fail("cancel", mode);
  const code = q.get("code");
  if (!code || code.length > 2048) return fail("code", mode);
  let who;
  try {
    const cfg = googleConfig(auth.env, url.origin);
    who = checkClaims(await exchangeCode(cfg, code, ch.data.verifier), { clientId: cfg.clientId, nonce: ch.data.nonce });
  } catch (e) {
    auth.hit("login:" + ip, 10, 600000, 900000);
    console.warn("google callback rejected:", e && e.message); // 토큰·코드는 남기지 않는다
    return fail("token", mode);
  }
  const linked = auth.sql.exec("SELECT user_id FROM google_links WHERE sub = ?", who.sub).toArray()[0];
  if (mode === "link") {
    if (!ch.user_id || !auth.userRow(ch.user_id)) return fail("expired", "link");
    if (linked && linked.user_id !== ch.user_id) return fail("taken", "link");
    if (googleLinkOf(auth.sql, ch.user_id) && !linked) return fail("already", "link");
    if (!linked) auth.sql.exec("INSERT INTO google_links(sub,user_id,email,created_at) VALUES(?,?,?,?)", who.sub, ch.user_id, who.email, Date.now());
    return back(req, "#/settings/google?google=linked", [clear]);
  }
  if (linked && auth.userRow(linked.user_id)) {
    const sid = await auth.newSession(linked.user_id, req.headers.get("user-agent"));
    return back(req, "#/", [clear, auth.cookie(req, sid, 30 * 86400)]);
  }
  if (!auth.signupOpen()) return fail("closed");
  // 처음 보는 구글 계정: 바로 만들지 않고 임시로 두고, 화면에서 동의 3개를 받은 뒤 만든다
  const pendId = randomToken("", 16);
  auth.sql.exec("DELETE FROM challenges WHERE expires_at < ?", Date.now());
  auth.sql.exec("INSERT INTO challenges(id,kind,user_id,challenge,data,expires_at) VALUES(?,?,?,?,?,?)", pendId, "gsignup", null, await sha256hex("gsignup:" + pendId),
    JSON.stringify({ sub: who.sub, email: who.email, name: who.name }), Date.now() + FLOW_MS);
  return back(req, "#/google-signup", [clear, tmpCookie(req, PENDING_COOKIE, pendId, FLOW_MS / 1000)]);
}
