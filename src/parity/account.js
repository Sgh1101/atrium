// 기존 허브 기능 이어받기 — 영역: account (이 파일은 이 영역 세션만 고친다)
// 대조표 #33 금고 링크·만료 · #34 닫아도 오는 알림(Web Push) · #35 기기 코드 · #36 워치 API
// migrate(app): 이 영역 표 만들기 (CREATE TABLE IF NOT EXISTS 만, 기존 표는 건드리지 않음)
// route(app, c): 주인(화면, 세션 확인됨) 요청 + 기기 코드 요청(/api/watch* 만, 워커가 길을 제한하고 여기서 코드를 다시 확인)
// agentRoute(app, c): 에이전트(코드) 요청 /api/agent/*
import { sha256hex, randomToken, b64u, unb64u } from "../lib/crypto.js";
import { validDay, addDays, dayMs } from "../lib/time.js";
import { CHANNELS, CHANNEL_KEYS, validChannel, secretsIn } from "../channels.js";

const te = new TextEncoder();
const MAX_LINKS = 200, MAX_PUSH = 10, MAX_DEVICES = 10, PUSH_TIMEOUT_MS = 5000, SOON_DAYS = 7;
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const SITE = "mailto:noreply@atrium.invalid"; // VAPID sub (연락처). 개인 주소를 넣지 않는다

export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  q(`CREATE TABLE IF NOT EXISTS acct_links(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, url TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
     expires_on TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  q(`CREATE TABLE IF NOT EXISTS acct_push(endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, prefs TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
     last_at INTEGER, last_status TEXT)`);
  q(`CREATE TABLE IF NOT EXISTS acct_devices(id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_at INTEGER, revoked_at INTEGER)`);
  q("CREATE TABLE IF NOT EXISTS acct_keys(k TEXT PRIMARY KEY, v TEXT NOT NULL)"); // VAPID 개인키(서버만). 내보내기에 넣지 않는다
}

// ================= Web Push: RFC 8291(aes128gcm) + RFC 8292(VAPID) =================
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
/** 구독 키(p256dh·auth, base64url)로 내용 암호화 → aes128gcm 본문 (레코드 하나) */
export async function pushEncrypt(p256dh, auth, plain) {
  const uaPub = unb64u(p256dh), authSecret = unb64u(auth);
  const kp = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, kp.privateKey, 256));
  const ikm = await hkdf(authSecret, secret, cat(te.encode("WebPush: info\0"), uaPub, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const body = typeof plain === "string" ? te.encode(plain) : plain;
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(body, new Uint8Array([2])))); // 0x02 = 마지막 레코드
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct); // salt · 레코드 크기 4096 · 키 길이 · 서버 공개키 · 암호문
}
export const vapidPublic = (jwk) => b64u(cat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
/** VAPID 인증 헤더 값: "vapid t=<JWT ES256>, k=<공개키>" */
export async function vapidAuth(jwk, endpoint, now = Date.now()) {
  const head = b64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SITE })));
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(head + "." + body)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapidPublic(jwk)}`;
}
export async function newVapidJwk() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const j = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { x: j.x, y: j.y, d: j.d };
}
// 알려진 브라우저 푸시 서버만 (https). 시험용 HOOK_ALLOW_LOCAL=1 이면 http://127.0.0.1 도 허용(웹훅 규칙과 같음)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com$/, /^web\.push\.apple\.com$/];
export function validPushEndpoint(u, env = {}) {
  let url; try { url = new URL(String(u)); } catch { return false; }
  if (String(u).length > 1000 || url.username || url.password) return false;
  if (env.HOOK_ALLOW_LOCAL === "1" && (url.hostname === "127.0.0.1" || url.hostname === "localhost") && (url.protocol === "http:" || url.protocol === "https:")) return true;
  return url.protocol === "https:" && !url.port && PUSH_HOSTS.some(re => re.test(url.hostname));
}

async function vapid(app) {
  if (app._acctVapid) return app._acctVapid;
  let r = app.sql.exec("SELECT v FROM acct_keys WHERE k = 'vapid'").toArray()[0];
  if (!r) { app.sql.exec("INSERT OR IGNORE INTO acct_keys(k,v) VALUES('vapid', ?)", JSON.stringify(await newVapidJwk())); r = app.sql.exec("SELECT v FROM acct_keys WHERE k = 'vapid'").one(); }
  return (app._acctVapid = JSON.parse(r.v));
}
const pushCount = (app) => app.sql.exec("SELECT COUNT(*) AS n FROM acct_push").one().n;
const parsePrefs = (s) => { try { const p = JSON.parse(s || "{}"); return p && typeof p === "object" ? p : {}; } catch { return {}; } };
function cleanPrefs(p) {
  p = p && typeof p === "object" ? p : {};
  const channels = Array.isArray(p.channels) ? [...new Set(p.channels.filter(validChannel))] : CHANNEL_KEYS;
  return { channels, preview: p.preview !== false };
}
const hostOf = (u) => { try { return new URL(u).host; } catch { return "?"; } };
function shapePush(r) { return { id: r.endpoint.length > 12 ? r.endpoint.slice(-12) : r.endpoint, host: hostOf(r.endpoint), prefs: cleanPrefs(parsePrefs(r.prefs)), createdAt: r.created_at, lastAt: r.last_at, lastStatus: r.last_status }; }
function savePush(app, b, HttpError) {
  const sub = b.subscription || b, keys = sub.keys || {};
  if (!validPushEndpoint(sub.endpoint, app.env)) throw new HttpError(400, "푸시 주소가 올바르지 않아요 (브라우저 푸시 서버의 https 주소만 받아요)");
  let pub, auth;
  try { pub = unb64u(keys.p256dh); auth = unb64u(keys.auth); } catch { throw new HttpError(400, "푸시 키가 올바르지 않아요"); }
  if (pub.length !== 65 || pub[0] !== 4 || auth.length !== 16) throw new HttpError(400, "푸시 키가 올바르지 않아요");
  const prefs = JSON.stringify(cleanPrefs(b.prefs));
  app.sql.exec("INSERT INTO acct_push(endpoint,p256dh,auth,prefs,created_at) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, prefs=excluded.prefs",
    String(sub.endpoint), String(keys.p256dh), String(keys.auth), prefs, Date.now());
  app.sql.exec("DELETE FROM acct_push WHERE endpoint NOT IN (SELECT endpoint FROM acct_push ORDER BY created_at DESC LIMIT ?)", MAX_PUSH); // 기기는 10개까지, 오래된 것부터 지움
}
/** 구독 하나에 보내기 → 상태(숫자 · "timeout" · 0). 404·410·403 이면 구독을 지운다 */
export async function sendPush(app, sub, payload) {
  let status = 0;
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), PUSH_TIMEOUT_MS);
  try {
    if (!validPushEndpoint(sub.endpoint, app.env)) throw new Error("bad endpoint");
    const jwk = await vapid(app);
    const body = await pushEncrypt(sub.p256dh, sub.auth, JSON.stringify(payload));
    const res = await fetch(sub.endpoint, { method: "POST", body, signal: ac.signal, redirect: "manual",
      headers: { "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "high", authorization: await vapidAuth(jwk, sub.endpoint) } });
    status = res.status;
  } catch (e) { status = e && e.name === "AbortError" ? "timeout" : 0; } finally { clearTimeout(t); }
  try {
    if (status === 404 || status === 410 || status === 403) app.sql.exec("DELETE FROM acct_push WHERE endpoint = ?", sub.endpoint);
    else app.sql.exec("UPDATE acct_push SET last_at = ?, last_status = ? WHERE endpoint = ?", Date.now(), String(status), sub.endpoint);
  } catch {}
  return status;
}
/** 새 글 알림 (app.say 가 글을 넣은 뒤 부른다 — 합칠 때 연결, needs/account.md). 주인 글은 보내지 않는다. 기다리지 않아도 된다 */
export function onMessage(app, row) {
  if (!row || row.author === "owner") return null;
  const subs = app.sql.exec("SELECT * FROM acct_push").toArray().filter(s => cleanPrefs(parsePrefs(s.prefs)).channels.includes(row.channel));
  if (!subs.length) return null;
  const who = row.author === "system" ? "Atrium" : (row.agent_id && app.agentRow(row.agent_id)?.name) || "에이전트";
  const where = `${CHANNELS[row.channel]?.name || row.channel} 채널`;
  const text = [...String(row.text || "")].slice(0, 140).join("");
  return Promise.allSettled(subs.map(s => sendPush(app, s, { t: `${who} · ${where}`, b: cleanPrefs(parsePrefs(s.prefs)).preview ? text : "새 글이 왔어요", v: "#/chat", id: row.id })));
}

// ================= 금고 링크 =================
function shapeLink(r, today) {
  const left = r.expires_on ? Math.round((dayMs(r.expires_on) - dayMs(today)) / 86400000) : null;
  return { id: r.id, title: r.title, url: r.url, note: r.note, expiresOn: r.expires_on, daysLeft: left, expired: left != null && left < 0, expiring: left != null && left >= 0 && left <= SOON_DAYS,
    createdAt: r.created_at, updatedAt: r.updated_at };
}
function listLinks(app) {
  const today = app.today();
  const links = app.sql.exec("SELECT * FROM acct_links ORDER BY CASE WHEN expires_on IS NULL THEN 1 ELSE 0 END, expires_on, id").toArray().map(r => shapeLink(r, today));
  return { today, links, soon: links.filter(l => l.expiring).length, expired: links.filter(l => l.expired).length };
}
function linkInput(b, cur, HttpError) {
  const title = b.title !== undefined ? oneLine(b.title, 60) : cur?.title;
  if (!title) throw new HttpError(400, "이름(title)이 필요해요");
  let url = b.url !== undefined ? oneLine(b.url, 500) : (cur?.url || "");
  if (url) { let u; try { u = new URL(url); } catch { throw new HttpError(400, "주소(url)는 https:// 로 시작하는 주소예요"); } if (!["https:", "http:"].includes(u.protocol) || u.username || u.password) throw new HttpError(400, "주소(url)는 https:// 로 시작하는 주소예요 (아이디·비밀번호를 넣은 주소는 안 돼요)"); url = u.toString(); }
  const note = b.note !== undefined ? String(b.note ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, 300) : (cur?.note || "");
  let exp = "expiresOn" in b ? b.expiresOn : "expires_on" in b ? b.expires_on : undefined;
  if (exp === undefined) exp = cur?.expires_on ?? null;
  else if (exp === null || exp === "") exp = null;
  else { exp = validDay(exp); if (!exp) throw new HttpError(400, "만료일(expiresOn)은 YYYY-MM-DD 예요"); }
  const sec = secretsIn([title, url, note].join("\n"));
  if (sec.length) throw new HttpError(422, `비밀값처럼 보이는 내용(${sec.join(", ")})은 금고 링크에 적지 않아요. 값은 빼고 "어디에 있는지"만 적어 주세요`, { blocked: "secret" });
  return { title, url, note, exp };
}

// ================= 기기 코드 =================
const DEVICE_RE = /^dev_([a-z0-9]{6,16})_[A-Za-z0-9_-]{30,}$/;
function shapeDevice(r) { return { id: r.id, name: r.name, createdAt: r.created_at, lastAt: r.last_at, revokedAt: r.revoked_at, active: !r.revoked_at }; }
const listDevices = (app) => app.sql.exec("SELECT * FROM acct_devices ORDER BY revoked_at IS NOT NULL, created_at DESC").toArray().map(shapeDevice);
async function deviceFrom(app, req, HttpError) {
  const tok = req.headers.get("x-atrium-device-token");
  if (!tok) return null; // 세션(주인 화면)으로 온 요청
  const ip = req.headers.get("x-atrium-ip") || "local";
  if (app.lockedFor("device:" + ip)) throw new HttpError(429, "기기 코드를 여러 번 틀렸어요. 잠시 뒤에 다시 해 주세요");
  const r = DEVICE_RE.test(tok) ? app.sql.exec("SELECT * FROM acct_devices WHERE hash = ? AND revoked_at IS NULL", await sha256hex("device:" + tok)).toArray()[0] : null;
  if (!r) { app.hit("device:" + ip, 20, 600000, 900000); throw new HttpError(401, "기기 코드가 없거나 끊겼어요"); }
  if (!r.last_at || Date.now() - r.last_at > 60000) app.sql.exec("UPDATE acct_devices SET last_at = ? WHERE id = ?", Date.now(), r.id);
  return r;
}

// ================= 워치 =================
function watchMsg(app, m) {
  const s = app.shapeMsg(m);
  return { id: s.id, channel: s.channel, channelName: CHANNELS[s.channel]?.name || s.channel, author: s.author, name: s.name, text: [...s.text].slice(0, 300).join(""), ts: s.ts, replyTo: s.replyTo };
}
function watchHome(app) {
  const today = app.today(), now = Date.now();
  const chans = app.channelsState(), inbox = app.inboxSummary();
  const chat = chans.reduce((n, c) => n + c.unread, 0);
  const nowHm = new Date(now + 9 * 3600e3).toISOString().slice(11, 16);
  const events = app.listEvents(today, addDays(today, 6)).filter(e => e.day > today || !e.time || e.time >= nowHm).slice(0, 3)
    .map(e => ({ id: e.id, title: e.title, day: e.day, time: e.time, endTime: e.endTime, when: e.when, location: e.location || undefined }));
  const recent = app.sql.exec("SELECT * FROM messages WHERE author != 'owner' ORDER BY id DESC LIMIT 5").toArray().map(m => watchMsg(app, m));
  const latest = app.sql.exec("SELECT MAX(id) AS m FROM messages").one().m || 0;
  return { name: app.ownerName(), today, now, unread: { chat, inbox: inbox.unread, total: chat + inbox.unread, byChannel: chans.map(c => ({ key: c.key, name: c.name, unread: c.unread })) },
    next: events[0] || null, events, alerts: recent, latest, reminders: app.dueReminders(now) };
}
function watchAlerts(app, since) {
  const latest = app.sql.exec("SELECT MAX(id) AS m FROM messages").one().m || 0;
  const s = intId(since);
  if (!s) return { latest, alerts: [] }; // since 가 없으면 지금 위치만
  const rows = app.sql.exec("SELECT * FROM messages WHERE id > ? AND author != 'owner' ORDER BY id LIMIT 60", s).toArray();
  return { latest: Math.max(s, rows.length ? rows.at(-1).id : s, latest), alerts: rows.slice(-20).map(m => watchMsg(app, m)) };
}

// ================= 주인 (화면) · 기기 =================
export async function route(app, c) {
  const { req, p, M, q, b, json, HttpError, actor } = c;
  let m;
  // ----- 워치 (주인 세션 또는 기기 코드) -----
  if (p === "/api/watch" || p.startsWith("/api/watch/")) {
    const dev = await deviceFrom(app, req, HttpError);
    if (p === "/api/watch" && M === "GET") return json({ ...watchHome(app), device: dev ? { id: dev.id, name: dev.name } : null });
    if (p === "/api/watch/alerts" && M === "GET") return json(watchAlerts(app, q.get("since")));
    if (p === "/api/watch/chat" && M === "GET") {
      const ch = q.get("channel") || "general"; if (!validChannel(ch)) throw new HttpError(400, `channel 은 ${CHANNEL_KEYS.join(" · ")} 중 하나예요`);
      const lim = Math.min(60, intId(q.get("limit")) || 30), before = intId(q.get("before"));
      const rows = before ? app.sql.exec("SELECT * FROM messages WHERE channel = ? AND id < ? ORDER BY id DESC LIMIT ?", ch, before, lim).toArray()
        : app.sql.exec("SELECT * FROM messages WHERE channel = ? ORDER BY id DESC LIMIT ?", ch, lim).toArray();
      return json({ channel: ch, name: CHANNELS[ch].name, messages: rows.reverse().map(r => watchMsg(app, r)), more: rows.length === lim });
    }
    if (p === "/api/watch/send" && M === "POST") {
      const r = app.say(actor, { text: b.text, channel: "general", ...(b.replyTo ? { replyTo: b.replyTo } : {}) });
      if (dev) app.audit(actor, "watch.send", { detail: `기기 "${dev.name}"에서 일반 채널에 보냄` });
      return json({ ok: true, message: r.message ? watchMsg(app, app.sql.exec("SELECT * FROM messages WHERE id = ?", r.message.id).one()) : null }, 201);
    }
    throw new HttpError(404, "없는 워치 API 예요 (GET /api/watch · /api/watch/alerts?since= · /api/watch/chat?channel= · POST /api/watch/send)");
  }
  if (req.headers.get("x-atrium-device-token")) throw new HttpError(403, "기기 코드로는 /api/watch 만 쓸 수 있어요");

  // ----- 금고 링크 -----
  if (p === "/api/vault/links" && M === "GET") return json(listLinks(app));
  if (p === "/api/vault/links" && M === "POST") {
    if (app.sql.exec("SELECT COUNT(*) AS n FROM acct_links").one().n >= MAX_LINKS) throw new HttpError(400, `금고 링크는 ${MAX_LINKS}개까지예요`);
    const x = linkInput(b, null, HttpError), now = Date.now();
    const r = app.sql.exec("INSERT INTO acct_links(title,url,note,expires_on,created_at,updated_at) VALUES(?,?,?,?,?,?) RETURNING *", x.title, x.url, x.note, x.exp, now, now).one();
    app.audit(actor, "vault.link_add", { area: "personal", target: r.id, detail: `금고 링크 추가: ${x.title}` });
    return json({ link: shapeLink(r, app.today()) }, 201);
  }
  if ((m = p.match(/^\/api\/vault\/links\/(\d+)$/))) {
    const cur = app.sql.exec("SELECT * FROM acct_links WHERE id = ?", +m[1]).toArray()[0];
    if (!cur) throw new HttpError(404, "없는 금고 링크예요");
    if (M === "PUT" || M === "PATCH") {
      const x = linkInput(b, cur, HttpError);
      const r = app.sql.exec("UPDATE acct_links SET title = ?, url = ?, note = ?, expires_on = ?, updated_at = ? WHERE id = ? RETURNING *", x.title, x.url, x.note, x.exp, Date.now(), cur.id).one();
      app.audit(actor, "vault.link_update", { area: "personal", target: cur.id, detail: `금고 링크 고침: ${x.title}` });
      return json({ link: shapeLink(r, app.today()) });
    }
    if (M === "DELETE") {
      app.sql.exec("DELETE FROM acct_links WHERE id = ?", cur.id);
      app.audit(actor, "vault.link_delete", { area: "personal", target: cur.id, detail: `금고 링크 지움: ${cur.title}` });
      return json({ deleted: cur.id });
    }
  }

  // ----- 푸시 -----
  if (p === "/api/push" && M === "GET") {
    const subs = app.sql.exec("SELECT * FROM acct_push ORDER BY created_at DESC").toArray();
    const mine = b.endpoint || q.get("endpoint");
    return json({ key: vapidPublic(await vapid(app)), devices: subs.length, subscriptions: subs.map(shapePush), current: mine ? (subs.find(s => s.endpoint === mine) ? shapePush(subs.find(s => s.endpoint === mine)) : null) : undefined, channels: CHANNEL_KEYS.map(k => ({ key: k, name: CHANNELS[k].name })) });
  }
  if (p === "/api/push" && M === "POST") {
    const had = pushCount(app);
    savePush(app, b, HttpError);
    if (pushCount(app) > had) app.audit(actor, "push.subscribe", { detail: `닫아도 오는 알림 켬 (${hostOf(String((b.subscription || b).endpoint))})` });
    return json({ ok: true, devices: pushCount(app) }, 201);
  }
  if (p === "/api/push" && M === "DELETE") {
    const ep = b.endpoint || q.get("endpoint");
    if (ep) app.sql.exec("DELETE FROM acct_push WHERE endpoint = ?", String(ep)); else app.sql.exec("DELETE FROM acct_push");
    app.audit(actor, "push.unsubscribe", { detail: ep ? "이 기기 알림 끔" : "모든 기기 알림 끔" });
    return json({ ok: true, devices: pushCount(app) });
  }
  if (p === "/api/push/test" && M === "POST") {
    if (app.lockedFor("pushtest")) throw new HttpError(429, "시험 알림을 너무 자주 보냈어요. 잠시 뒤에 다시 해 주세요");
    app.hit("pushtest", 20, 3600000, 600000);
    const subs = app.sql.exec("SELECT * FROM acct_push" + (b.endpoint ? " WHERE endpoint = ?" : ""), ...(b.endpoint ? [String(b.endpoint)] : [])).toArray();
    const results = await Promise.all(subs.map(s => sendPush(app, s, { t: "알림 시험", b: "앱을 닫아도 이렇게 와요", v: "#/settings/push", force: true })));
    return json({ ok: true, sent: results.length, delivered: results.filter(s => typeof s === "number" && s >= 200 && s < 300).length, results: results.map(String) });
  }

  // ----- 기기 코드 -----
  if (p === "/api/device-codes" && M === "GET") return json({ devices: listDevices(app) });
  if (p === "/api/device-codes" && M === "POST") {
    const name = oneLine(b.name, 30);
    if (!name) throw new HttpError(400, "기기 이름(name)이 필요해요 (예: 시계)");
    if (app.sql.exec("SELECT COUNT(*) AS n FROM acct_devices WHERE revoked_at IS NULL").one().n >= MAX_DEVICES) throw new HttpError(400, `쓰는 기기 코드는 ${MAX_DEVICES}개까지예요. 안 쓰는 코드를 먼저 끊어 주세요`);
    const uid = app.meta("user"), code = randomToken(`dev_${uid}_`, 32), id = "d" + randomToken("", 6).replace(/[-_]/g, "x");
    const now = Date.now();
    app.sql.exec("INSERT INTO acct_devices(id,name,hash,created_at) VALUES(?,?,?,?)", id, name, await sha256hex("device:" + code), now);
    app.audit(actor, "device.create", { target: id, detail: `기기 코드 만듦: ${name}` });
    return json({ device: shapeDevice(app.sql.exec("SELECT * FROM acct_devices WHERE id = ?", id).one()), code, note: "이 코드는 지금 한 번만 보여요. 기기에 넣은 뒤 이 창을 닫아 주세요" }, 201);
  }
  if ((m = p.match(/^\/api\/device-codes\/([A-Za-z0-9_-]{1,40})$/)) && M === "DELETE") {
    const r = app.sql.exec("SELECT * FROM acct_devices WHERE id = ?", m[1]).toArray()[0];
    if (!r) throw new HttpError(404, "없는 기기 코드예요");
    if (!r.revoked_at) { app.sql.exec("UPDATE acct_devices SET revoked_at = ? WHERE id = ?", Date.now(), r.id); app.audit(actor, "device.revoke", { target: r.id, detail: `기기 코드 끊음: ${r.name}` }); }
    return json({ device: shapeDevice(app.sql.exec("SELECT * FROM acct_devices WHERE id = ?", r.id).one()) });
  }
  return null;
}

// ================= 에이전트 =================
export async function agentRoute(app, c) {
  const { p, M, json, agent } = c;
  if (p === "/api/agent/vault/links" && M === "GET") {
    app.guard({ id: agent.id, name: agent.name }, "personal", "read", "금고 링크 보기");
    const { today, links, soon, expired } = listLinks(app);
    return json({ today, soon, expired, links: links.map(({ createdAt, updatedAt, ...l }) => l) });
  }
  return null;
}
