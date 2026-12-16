// 영역 account 시험: #33 금고 링크·만료 · #34 Web Push(암호화 단위 + 구독·시험 발송은 로컬 받는 서버로) · #35 기기 코드 · #36 워치 API
// 실제 브라우저 푸시 서버로는 보내지 않는다(HOOK_ALLOW_LOCAL=1 일 때만 http://127.0.0.1 허용).
import http from "node:http";
import { startServer, client, agentClient } from "./server.mjs";
import { pushEncrypt, vapidAuth, vapidPublic, newVapidJwk, validPushEndpoint } from "../src/parity/account.js";
import { b64u, unb64u } from "../src/lib/crypto.js";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const te = new TextEncoder(), td = new TextDecoder();
const subtle = crypto.subtle;
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hkdf(salt, ikm, info, len) { const k = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]); return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8)); }

// 브라우저(받는 쪽) 흉내: 키 만들기 · aes128gcm 풀기 (RFC 8291)
async function makeUA() {
  const kp = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const pub = new Uint8Array(await subtle.exportKey("raw", kp.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
  return { kp, pub, auth, keys: { p256dh: b64u(pub), auth: b64u(auth) } };
}
async function decrypt(ua, body) {
  const salt = body.slice(0, 16), rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0), idlen = body[20], asPub = body.slice(21, 21 + idlen), ct = body.slice(21 + idlen);
  const asKey = await subtle.importKey("raw", asPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, ua.kp.privateKey, 256));
  const ikm = await hkdf(ua.auth, secret, cat(te.encode("WebPush: info\0"), ua.pub, asPub), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const pt = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), ct));
  if (pt.at(-1) !== 2) throw new Error("마지막 레코드 표시(0x02)가 없음");
  return { rs, idlen, text: td.decode(pt.slice(0, -1)) };
}
async function verifyVapid(header, endpoint) {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(\S+)$/.exec(header || ""); if (!m) return { ok: false, why: "모양" };
  const raw = unb64u(m[4]);
  const key = await subtle.importKey("raw", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unb64u(m[3]), te.encode(m[1] + "." + m[2]));
  const claims = JSON.parse(td.decode(unb64u(m[2])));
  return { ok: ok && claims.aud === new URL(endpoint).origin && claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400 && /^mailto:|^https:/.test(claims.sub), k: m[4], claims };
}

// ---------- 단위: 암호화 · VAPID · 주소 ----------
{
  const ua = await makeUA();
  const body = await pushEncrypt(ua.keys.p256dh, ua.keys.auth, JSON.stringify({ t: "제목", b: "한글 본문" }));
  const d = await decrypt(ua, body);
  check("암호화(aes128gcm): 받는 쪽 키로 풀림 · 레코드 4096 · 키 65바이트", JSON.parse(d.text).b === "한글 본문" && d.rs === 4096 && d.idlen === 65, d);
  const other = await makeUA();
  let failed = false; try { await decrypt(other, body); } catch { failed = true; }
  check("암호화: 다른 기기 키로는 안 풀림", failed);
  const b2 = await pushEncrypt(ua.keys.p256dh, ua.keys.auth, "same");
  check("암호화: 매번 새 salt·서버 키", b64u(b2.slice(0, 16)) !== b64u(body.slice(0, 16)) && b64u(b2.slice(21, 86)) !== b64u(body.slice(21, 86)));
  const jwk = await newVapidJwk(), ep = "https://fcm.googleapis.com/fcm/send/abc";
  const v = await verifyVapid(await vapidAuth(jwk, ep), ep);
  check("VAPID: ES256 서명 확인 · aud=푸시 서버 · exp 24시간 안 · k=공개키", v.ok && v.k === vapidPublic(jwk) && unb64u(v.k).length === 65, v);
  check("VAPID: 개인키(d)는 헤더에 없음", !(await vapidAuth(jwk, ep)).includes(jwk.d));
  const env = {};
  check("푸시 주소: 알려진 https 서버만", validPushEndpoint("https://fcm.googleapis.com/fcm/send/x", env) && validPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x", env)
    && validPushEndpoint("https://wns2-par02p.notify.windows.com/w/?token=x", env) && validPushEndpoint("https://web.push.apple.com/QGx", env));
  check("푸시 주소: http · 다른 호스트 · 비슷한 이름 · 사설 · 포트 · 계정 넣은 주소는 거절", !validPushEndpoint("http://fcm.googleapis.com/x", env) && !validPushEndpoint("https://evil.example/x", env)
    && !validPushEndpoint("https://fcm.googleapis.com.evil.example/x", env) && !validPushEndpoint("https://evilfcm.googleapis.com/x", env) && !validPushEndpoint("http://127.0.0.1:9/x", env)
    && !validPushEndpoint("https://fcm.googleapis.com:8443/x", env) && !validPushEndpoint("https://a:b@fcm.googleapis.com/x", env) && !validPushEndpoint("https://notify.windows.com.evil.example/x", env));
  check("푸시 주소: 시험(HOOK_ALLOW_LOCAL=1)에서만 127.0.0.1", validPushEndpoint("http://127.0.0.1:9/x", { HOOK_ALLOW_LOCAL: "1" }) && !validPushEndpoint("http://10.0.0.1/x", { HOOK_ALLOW_LOCAL: "1" }));
}

// ---------- 서버 ----------
const got = [];
const pushSrv = http.createServer((req, res) => { const chunks = []; req.on("data", c => chunks.push(c)).on("end", () => { got.push({ url: req.url, headers: req.headers, body: new Uint8Array(Buffer.concat(chunks)) }); res.writeHead(req.url.includes("gone") ? 410 : 201).end(); }); });
await new Promise(r => pushSrv.listen(0, "127.0.0.1", r));
const pushBase = `http://127.0.0.1:${pushSrv.address().port}`;
const srv = await startServer();
const consent = { terms: true, privacy: true, age14: true };
try {
  const A = client(srv.url);
  await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent } });
  const B = client(srv.url);
  await B.call("/api/auth/signup/password", { method: "POST", body: { name: "다른 사람", login: "other1", password: "correct-horse-8", consent } });

  // ===== #33 금고 링크 =====
  const today = (await A.call("/api/home")).data.today;
  const plus = (n) => { const [y, m, d] = today.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); };
  let r = await A.call("/api/vault/links", { method: "POST", body: { title: "도메인 갱신", url: "https://registrar.example/domains", expiresOn: plus(3), note: "카드 자동결제" } });
  check("금고 링크 추가 · 3일 남음 → 곧 만료", r.status === 201 && r.data.link.daysLeft === 3 && r.data.link.expiring && !r.data.link.expired, r.data);
  const l1 = r.data.link.id;
  await A.call("/api/vault/links", { method: "POST", body: { title: "인증서", expiresOn: plus(30) } });
  await A.call("/api/vault/links", { method: "POST", body: { title: "지난 구독", expiresOn: plus(-1) } });
  await A.call("/api/vault/links", { method: "POST", body: { title: "만료 없음" } });
  r = await A.call("/api/vault/links");
  check("목록: 만료일 순 · 곧 만료 1 · 만료됨 1", r.data.links.length === 4 && r.data.soon === 1 && r.data.expired === 1 && r.data.links[0].title === "지난 구독" && r.data.links.at(-1).title === "만료 없음", r.data);
  check("이름 없으면 400 · 날짜 틀리면 400", (await A.call("/api/vault/links", { method: "POST", body: { title: " " } })).status === 400 && (await A.call("/api/vault/links", { method: "POST", body: { title: "x", expiresOn: "2026-02-30" } })).status === 400);
  check("javascript: 주소 · 계정 넣은 주소 거절", (await A.call("/api/vault/links", { method: "POST", body: { title: "x", url: "javascript:alert(1)" } })).status === 400 && (await A.call("/api/vault/links", { method: "POST", body: { title: "x", url: "https://u:p@a.example" } })).status === 400);
  r = await A.call("/api/vault/links", { method: "POST", body: { title: "깃허브", note: "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8" } });
  check("비밀값(토큰)은 저장 안 함(422)", r.status === 422 && r.data.blocked === "secret", r);
  r = await A.call(`/api/vault/links/${l1}`, { method: "PUT", body: { expiresOn: plus(20) } });
  check("고치기: 만료일만 바꿈 → 다른 칸 유지 · 곧 만료 아님", r.status === 200 && r.data.link.title === "도메인 갱신" && r.data.link.note === "카드 자동결제" && !r.data.link.expiring, r.data);
  check("만료일 지우기(null)", (await A.call(`/api/vault/links/${l1}`, { method: "PUT", body: { expiresOn: null } })).data.link.expiresOn === null);
  check("지우기 · 없는 것 404", (await A.call(`/api/vault/links/${l1}`, { method: "DELETE" })).status === 200 && (await A.call(`/api/vault/links/${l1}`, { method: "DELETE" })).status === 404);
  check("다른 사용자는 안 보임", (await B.call("/api/vault/links")).data.links.length === 0);
  check("로그인 없으면 401", (await client(srv.url).call("/api/vault/links")).status === 401);
  // 에이전트: 개인정보 보기 권한이 있어야
  r = await A.call("/api/agents/connect", { method: "POST", body: { name: "Cue" } });
  const cueId = r.data.agent.id;
  const CUE = (await fetch(`${srv.url}/api/connect?code=${r.data.code}`).then(x => x.json())).code;
  const cue = agentClient(srv.url, CUE);
  r = await cue("/api/agent/vault/links");
  check("에이전트: 권한 없으면 403(기본 꺼짐)", r.status === 403 && r.data.needs?.area === "personal", r);
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "personal", mode: "read", on: true } });
  r = await cue("/api/agent/vault/links", { viaQuery: true });
  check("에이전트: 개인정보 보기 켜면 목록 + 곧 만료 수", r.status === 200 && r.data.links.length === 3 && r.data.expired === 1, r.data);
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "personal", mode: "read", on: false } });
  check("에이전트: 끄면 바로 403", (await cue("/api/agent/vault/links")).status === 403);
  const audit = (await A.call("/api/audit?area=personal")).data.items;
  check("기록: 추가·고침·지움 · 에이전트 열람 허용/거부", ["vault.link_add", "vault.link_update", "vault.link_delete"].every(a => audit.some(x => x.action === a)) && audit.some(x => x.actor === "agent" && x.result === "denied") && audit.some(x => x.actor === "agent" && x.result === "ok"));

  // ===== #34 푸시 =====
  r = await A.call("/api/push");
  const key = r.data.key;
  check("푸시: 공개키(65바이트, 처음 쓸 때 만듦) · 기기 0", r.status === 200 && unb64u(key).length === 65 && unb64u(key)[0] === 4 && r.data.devices === 0, r.data);
  check("푸시: 같은 키 유지 · 다른 사용자는 다른 키", (await A.call("/api/push")).data.key === key && (await B.call("/api/push")).data.key !== key);
  check("푸시: 응답에 개인키 없음", !JSON.stringify(r.data).includes('"d"'));
  const ua = await makeUA(), ua2 = await makeUA();
  check("구독: 알 수 없는 푸시 서버 거절", (await A.call("/api/push", { method: "POST", body: { subscription: { endpoint: "https://evil.example/push", keys: ua.keys } } })).status === 400);
  check("구독: 키 모양 틀리면 거절", (await A.call("/api/push", { method: "POST", body: { subscription: { endpoint: pushBase + "/a", keys: { p256dh: "AAAA", auth: ua.keys.auth } } } })).status === 400);
  r = await A.call("/api/push", { method: "POST", body: { subscription: { endpoint: pushBase + "/a", keys: ua.keys }, prefs: { channels: ["security", "nope"], preview: false } } });
  check("구독 등록 → 기기 1", r.status === 201 && r.data.devices === 1, r.data);
  await A.call("/api/push", { method: "POST", body: { subscription: { endpoint: pushBase + "/gone", keys: ua2.keys } } });
  r = await A.call("/api/push?endpoint=" + encodeURIComponent(pushBase + "/a"));
  check("구독 목록: 기기 2 · 이 기기 설정(없는 채널 버림) · 주소 전체는 안 보임", r.data.devices === 2 && r.data.current?.prefs.channels.join() === "security" && r.data.current.prefs.preview === false && !JSON.stringify(r.data.subscriptions).includes(pushBase + "/a"), r.data);
  got.length = 0;
  r = await A.call("/api/push/test", { method: "POST", body: {} });
  check("시험 알림: 2곳에 보냄 · 1곳 도착(201) · 410 은 구독 지움", r.status === 200 && r.data.sent === 2 && r.data.delivered === 1 && (await A.call("/api/push")).data.devices === 1, r.data);
  const hit = got.find(g => g.url === "/a");
  check("받은 요청: aes128gcm · TTL · VAPID", !!hit && hit.headers["content-encoding"] === "aes128gcm" && hit.headers.ttl === "3600" && /^vapid t=/.test(hit.headers.authorization || ""), hit?.headers);
  const vv = hit && await verifyVapid(hit.headers.authorization, pushBase + "/a");
  check("받은 요청: VAPID 서명 맞음 · k = 화면에 준 공개키", !!vv?.ok && vv.k === key, vv);
  const plain = hit && JSON.parse((await decrypt(ua, hit.body)).text);
  check("받은 요청: 기기 키로 풀면 시험 알림 내용", plain?.t === "알림 시험" && plain.force === true, plain);
  check("다른 사용자의 시험 알림은 내 기기로 안 감", (await B.call("/api/push/test", { method: "POST", body: {} })).data.sent === 0);
  r = await A.call("/api/push", { method: "DELETE", body: { endpoint: pushBase + "/a" } });
  check("구독 삭제 → 기기 0", r.data.devices === 0);
  await A.call("/api/push", { method: "POST", body: { subscription: { endpoint: pushBase + "/a", keys: ua.keys } } });
  check("모두 끄기", (await A.call("/api/push", { method: "DELETE" })).data.devices === 0);

  // ===== #35 기기 코드 =====
  check("기기 이름 없으면 400", (await A.call("/api/device-codes", { method: "POST", body: { name: "" } })).status === 400);
  r = await A.call("/api/device-codes", { method: "POST", body: { name: "시계" } });
  const DEV = r.data.code, devId = r.data.device?.id;
  check("기기 코드 만들기: dev_<사용자id>_ 모양 · 원문은 이때 한 번", r.status === 201 && /^dev_u[a-z0-9]+_[A-Za-z0-9_-]{30,}$/.test(DEV), r.data);
  r = await A.call("/api/device-codes");
  check("목록에는 원문·해시 없음", r.data.devices.length === 1 && r.data.devices[0].active && !JSON.stringify(r.data).includes(DEV) && !JSON.stringify(r.data).includes("hash"), r.data);
  const dev = (path, opt = {}) => fetch(srv.url + path, { method: opt.method || "GET", headers: { authorization: "Bearer " + (opt.code || DEV), ...(opt.body ? { "content-type": "application/json" } : {}), ...(opt.headers || {}) }, body: opt.body ? JSON.stringify(opt.body) : undefined })
    .then(async x => ({ status: x.status, data: await x.json().catch(() => ({})) }));

  // ===== #36 워치 =====
  await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "워치 시험 전 글" } });
  r = await dev("/api/watch");
  check("워치 홈(기기 코드): 안 읽은 수 · 다음 일정 · 최근 알림 · 기기 이름", r.status === 200 && typeof r.data.unread?.total === "number" && "next" in r.data && Array.isArray(r.data.alerts) && r.data.device?.name === "시계", r.data);
  check("워치 홈: X-Device-Code 헤더도 됨", (await fetch(srv.url + "/api/watch", { headers: { "x-device-code": DEV } })).status === 200);
  const latest = (await dev("/api/watch/alerts")).data;
  check("워치 알림: since 없으면 지금 위치만", typeof latest.latest === "number" && latest.alerts.length === 0, latest);
  await A.call(`/api/agents/${cueId}/speak`, { method: "PUT", body: { channel: "general", on: true } });
  await cue("/api/messages", { method: "POST", body: { channel: "general", text: "새 일정 초안을 올려 두었어요" } });
  r = await dev("/api/watch/alerts?since=" + latest.latest);
  check("워치 알림: since 뒤 에이전트 글", r.status === 200 && r.data.alerts.length === 1 && r.data.alerts[0].name === "Cue" && r.data.latest > latest.latest, r.data);
  r = await dev("/api/watch/chat?channel=general");
  check("워치 대화: 일반 채널 최근 글", r.status === 200 && r.data.messages.some(m => m.text === "워치 시험 전 글"), r.data);
  check("워치 대화: 없는 채널 400", (await dev("/api/watch/chat?channel=nope")).status === 400);
  r = await dev("/api/watch/send", { method: "POST", body: { text: "시계에서 보냄" } });
  check("워치 보내기: 주인 이름으로 일반 채널", r.status === 201 && r.data.message.channel === "general" && r.data.message.author === "owner", r.data);
  check("워치 보내기: 비밀값은 막힘(say 규칙)", (await dev("/api/watch/send", { method: "POST", body: { text: "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8" } })).status === 422);
  check("워치 보내기는 CSRF 헤더 없이도 됨(쿠키 아님)", r.status === 201);
  check("기기 코드로 다른 API 는 403", (await dev("/api/home")).status === 403 && (await dev("/api/device-codes", { method: "POST", body: { name: "x" } })).status === 403 && (await dev("/api/vault/links")).status === 403);
  check("기기 코드로 에이전트 API 도 안 됨", (await dev("/api/agent/me")).status === 401);
  check("틀린 기기 코드 401 · 모양 틀리면 401", (await dev("/api/watch", { code: DEV.slice(0, -4) + "AAAA" })).status === 401 && (await dev("/api/watch", { code: "dev_x" })).status === 401);
  check("다른 사용자 id 로 바꾼 코드는 401", (await dev("/api/watch", { code: DEV.replace(/^dev_u[a-z0-9]+_/, "dev_uzzzzzzzzz_") })).status === 401);
  check("내부 헤더 위조 무시(x-atrium-device-token)", (await client(srv.url).call("/api/watch", { headers: { "x-atrium-device-token": DEV, "x-atrium-user": "u0" } })).status === 401);
  check("주인 화면(세션)도 워치 API 를 볼 수 있음", (await A.call("/api/watch")).status === 200 && (await A.call("/api/watch")).data.device === null);
  const audit2 = (await A.call("/api/audit?action=watch")).data.items;
  check("기록: 기기에서 보낸 글", audit2.some(x => x.action === "watch.send" && x.detail.includes("시계")));
  r = await A.call(`/api/device-codes/${devId}`, { method: "DELETE" });
  check("기기 코드 끊기 → 바로 401", r.status === 200 && !r.data.device.active && (await dev("/api/watch")).status === 401);
  check("없는 기기 404", (await A.call("/api/device-codes/dnope", { method: "DELETE" })).status === 404);
  const ipH = { "cf-connecting-ip": "203.0.113.50" };
  for (let i = 0; i < 20; i++) await dev("/api/watch", { code: DEV.slice(0, -5) + "Zz" + i, headers: ipH });
  check("기기 코드 20번 틀리면 잠김(429)", (await dev("/api/watch", { code: DEV, headers: ipH })).status === 429);
  check("기기 코드는 10개까지", await (async () => { for (let i = 0; i < 10; i++) await A.call("/api/device-codes", { method: "POST", body: { name: "기기" + i } }); return (await A.call("/api/device-codes", { method: "POST", body: { name: "넘침" } })).status === 400; })());
} catch (e) {
  fail++; console.log("✗ 예외:", e && e.stack || e);
} finally {
  await srv.stop(); pushSrv.close();
}
console.log(`\naccount: ${pass} 통과, ${fail} 실패`);
process.exit(fail ? 1 : 0);
