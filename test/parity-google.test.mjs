// 구글 로그인 시험 (#2 #40): 가짜 구글(로컬 http 서버)로 전체 흐름을 끝까지 확인한다.
//   꺼짐 스위치(값 없으면 404·google:false) · start(302, state·PKCE·nonce, Lax 쿠키) · callback(state 쿠키 · PKCE · iss·aud·exp·nonce·email_verified)
//   처음 온 구글 계정 → 임시 가입 → 동의 3개 → 가입 · 다음엔 바로 로그인 · 연결(link)·해제 · 내보내기·탈퇴 · SIGNUP=closed 면 새 가입 거절·연결된 사람만 로그인
// test/server.mjs 는 이 영역 몫이 아니라 고치지 않고, 여기서 wrangler dev 를 --var 로 직접 띄운다.
import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { startServer, client, spawnWrangler, killTree } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const consent = { terms: true, privacy: true, age14: true };
const CLIENT_ID = "test-client.apps.googleusercontent.com", CLIENT_SECRET = "gsec-" + randomBytes(12).toString("hex");
const b64u = (b) => Buffer.from(b).toString("base64url");

// ---------- 가짜 구글: 토큰 엔드포인트만 실제로 부른다(사람이 하는 동의 화면은 시험이 흉내) ----------
const codes = new Map(); // code → { challenge, claims, redirectUri }
const seen = [];         // 서버가 토큰 엔드포인트로 보낸 본문 (비밀값이 여기로만 가는지)
const fake = http.createServer((req, res) => {
  let body = ""; req.on("data", c => body += c).on("end", () => {
    if (req.method !== "POST" || !req.url.startsWith("/token")) { res.writeHead(404).end(); return; }
    const f = new URLSearchParams(body); seen.push(Object.fromEntries(f));
    const c = codes.get(f.get("code")); codes.delete(f.get("code"));
    const okPkce = c && createHash("sha256").update(f.get("code_verifier") || "").digest("base64url") === c.challenge;
    if (!c || !okPkce || f.get("client_id") !== CLIENT_ID || f.get("client_secret") !== CLIENT_SECRET || f.get("grant_type") !== "authorization_code" || f.get("redirect_uri") !== c.redirectUri) {
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_grant" })); return;
    }
    const idToken = [b64u(JSON.stringify({ alg: "RS256", typ: "JWT" })), b64u(JSON.stringify(c.claims)), b64u("sig")].join(".");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "ya29.fake", id_token: idToken, token_type: "Bearer", expires_in: 3599 }));
  });
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const FAKE = `http://127.0.0.1:${fake.address().port}`;

// ---------- 구글 값을 넣어 wrangler dev 띄우기 ----------
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const GROUPS = new Set();
process.on("exit", () => { for (const g of GROUPS) killTree(g, "SIGKILL"); });
async function startGoogle({ dir, vars = {} }) {
  const port = await freePort();
  const args = ["dev", "--port", String(port), "--ip", "127.0.0.1", "--local", "--persist-to", dir, "--var", "HOOK_ALLOW_LOCAL:1", "--var", "TRIAL_AGENTS:0"];
  for (const [k, v] of Object.entries({ GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: CLIENT_SECRET, GOOGLE_AUTH_BASE: FAKE + "/auth", GOOGLE_TOKEN_URL: FAKE + "/token", ...vars })) args.push("--var", `${k}:${v}`);
  const proc = spawnWrangler(args);
  GROUPS.add(proc.pid); proc.on("exit", () => GROUPS.delete(proc.pid));
  let log = "";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("서버가 90초 안에 안 떴어요\n" + log)), 90000);
    const on = (b) => { log += b; if (/Ready on/.test(log)) { clearTimeout(t); resolve(); } };
    proc.stdout.on("data", on); proc.stderr.on("data", on);
    proc.on("exit", (c) => { clearTimeout(t); reject(new Error(`서버가 꺼졌어요(${c})\n${log}`)); });
  });
  return { url: `http://localhost:${port}`, log: () => log,
    stop: () => new Promise((res) => { proc.once("exit", res); killTree(proc.pid); setTimeout(res, 5000); }) };
}

// 쿠키를 이름별로 모두 기억하는 브라우저 흉내 (atrium_sid · atrium_gst · atrium_gsu)
function browser(base) {
  const jar = new Map();
  const bodies = [];
  async function call(path, { method = "GET", body, headers = {}, csrf = true, cookies = true } = {}) {
    const h = { ...(body ? { "content-type": "application/json" } : {}), ...(csrf ? { "x-requested-with": "atrium" } : {}), ...headers };
    if (cookies && jar.size) h.cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
    const setc = r.headers.getSetCookie();
    for (const c of setc) { const m = /^([^=]+)=([^;]*)/.exec(c); if (!m) continue; if (/Max-Age=0/i.test(c)) jar.delete(m[1]); else jar.set(m[1], m[2]); }
    const text = await r.text(); bodies.push(text + " " + (r.headers.get("location") || "") + " " + setc.join(" "));
    let data = {}; try { data = JSON.parse(text); } catch {}
    return { status: r.status, data, headers: r.headers, location: r.headers.get("location") || "", setCookies: setc };
  }
  return { call, jar, bodies };
}

/** 구글 한 바퀴: start(또는 link 의 url) → (사람이 구글에서 동의) → callback. claims 를 바꿔 나쁜 경우를 만든다 */
async function googleTrip(B, srvUrl, { claims = {}, sub = "100000000000000000001", email = "owner@example.com", startUrl = null, mutate = null } = {}) {
  let auth;
  if (startUrl) auth = new URL(startUrl);
  else { const s = await B.call("/api/auth/google/start", { csrf: false }); if (s.status !== 302) return { start: s }; auth = new URL(s.location); }
  const q = auth.searchParams, code = "4/" + randomBytes(16).toString("hex");
  const now = Math.floor(Date.now() / 1000);
  codes.set(code, { challenge: q.get("code_challenge"), redirectUri: q.get("redirect_uri"),
    claims: { iss: "https://accounts.google.com", aud: CLIENT_ID, azp: CLIENT_ID, sub, email, email_verified: true, name: "주인", iat: now, exp: now + 3600, nonce: q.get("nonce"), ...claims } });
  let cb = `/api/auth/google/callback?state=${encodeURIComponent(q.get("state"))}&code=${encodeURIComponent(code)}&scope=openid`;
  if (mutate) cb = mutate(cb, code);
  const r = await B.call(cb, { csrf: false });
  return { auth, r, hash: r.location.replace(srvUrl + "/", "") };
}

let off, on, on2;
const dir = mkdtempSync(join(tmpdir(), "atrium-google-"));
try {
  // ========== 꺼짐: 값이 없으면 길이 없다 ==========
  off = await startServer();
  const O = client(off.url);
  let r = await O.call("/api/auth/session");
  check("꺼짐: 세션 응답 google:false", r.status === 200 && r.data.google === false, r.data);
  check("꺼짐: start 404 · callback 404", (await O.call("/api/auth/google/start", { csrf: false })).status === 404 && (await O.call("/api/auth/google/callback?state=x&code=y", { csrf: false })).status === 404);
  await O.call("/api/auth/signup/password", { method: "POST", body: { name: "꺼짐", login: "offuser", password: "correct-horse-9", consent } });
  check("꺼짐: 연결(POST link) 404 · 가입 마무리 404", (await O.call("/api/auth/google/link", { method: "POST" })).status === 404 && (await O.call("/api/auth/google/signup", { method: "POST", body: { name: "x", consent } })).status === 404);
  check("꺼짐: 기존 user 모양에 google:null", (await O.call("/api/auth/account")).data.user.google === null);
  await off.stop(); off = null;

  // ========== 켜짐 ==========
  on = await startGoogle({ dir });
  const B = browser(on.url);
  r = await B.call("/api/auth/session");
  check("켜짐: 세션 응답 google:true", r.data.google === true && r.data.signedIn === false, r.data);
  r = await B.call("/api/auth/google/start", { csrf: false });
  const loc = new URL(r.location || "http://x/");
  const gst = r.setCookies.find(c => c.startsWith("atrium_gst=")) || "";
  check("start: 구글로 302 (code · openid email profile · S256 · state · nonce · 콜백 주소)", r.status === 302 && loc.origin + loc.pathname === FAKE + "/auth" && loc.searchParams.get("response_type") === "code"
    && loc.searchParams.get("scope") === "openid email profile" && loc.searchParams.get("code_challenge_method") === "S256" && /^[A-Za-z0-9_-]{43}$/.test(loc.searchParams.get("code_challenge") || "")
    && loc.searchParams.get("state")?.length >= 16 && loc.searchParams.get("nonce")?.length >= 16 && loc.searchParams.get("client_id") === CLIENT_ID
    && loc.searchParams.get("redirect_uri") === on.url + "/api/auth/google/callback", r.location);
  check("start: state 를 HttpOnly · SameSite=Lax 쿠키에 묶음, 주소에 비밀값 없음", /HttpOnly/i.test(gst) && /SameSite=Lax/i.test(gst) && gst.includes(loc.searchParams.get("state")) && !r.location.includes(CLIENT_SECRET), gst);
  check("start: CSRF 헤더 없이 되는 최상위 이동(GET)", r.status === 302);

  // state 쿠키 없이(다른 브라우저에서 콜백만) → 거절 (로그인 CSRF)
  const X = browser(on.url);
  r = await X.call(`/api/auth/google/callback?state=${loc.searchParams.get("state")}&code=abc`, { csrf: false });
  check("callback: state 쿠키가 없으면 거절(google=state), 세션 없음", r.status === 302 && /#\/login\?google=state$/.test(r.location) && !X.jar.has("atrium_sid"), r.location);

  // 나쁜 id_token 들 → 모두 google=token, 세션 없음
  const bad = [
    ["iss 가 구글이 아님", { claims: { iss: "https://evil.example" } }],
    ["aud 가 다른 앱", { claims: { aud: "other.apps.googleusercontent.com", azp: "other" } }],
    ["시간 지남(exp)", { claims: { exp: Math.floor(Date.now() / 1000) - 3600 } }],
    ["email_verified=false", { claims: { email_verified: false } }],
    ["nonce 다름", { claims: { nonce: "wrong-nonce-xxxxxxxx" } }],
  ];
  for (const [name, opt] of bad) {
    const C = browser(on.url);
    const t = await googleTrip(C, on.url, opt);
    check(`id_token 확인: ${name} → 거절`, /#\/login\?google=token$/.test(t.r.location) && !C.jar.has("atrium_sid") && !C.jar.has("atrium_gsu"), t.r.location);
  }
  {
    const C = browser(on.url);
    const t = await googleTrip(C, on.url, { mutate: (cb, code) => { const c = codes.get(code); c.challenge = "x".repeat(43); return cb; } });
    check("PKCE: verifier 가 challenge 와 다르면 토큰 거절 → 로그인 안 됨", /google=token$/.test(t.r.location) && !C.jar.has("atrium_sid"), t.r.location);
  }

  // ---------- 처음 온 구글 계정 → 임시 가입 → 동의 → 가입 ----------
  const G = browser(on.url);
  let t = await googleTrip(G, on.url);
  check("처음 온 구글 계정: 바로 만들지 않고 /#/google-signup 으로 (임시 가입 쿠키, 세션 없음)", t.r.status === 302 && t.hash === "#/google-signup" && G.jar.has("atrium_gsu") && !G.jar.has("atrium_sid") && !G.jar.has("atrium_gst"), t);
  check("토큰 엔드포인트에 PKCE verifier · client_secret 을 서버만 보냄", seen.at(-1)?.code_verifier?.length >= 43 && seen.at(-1)?.client_secret === CLIENT_SECRET);
  check("임시 가입 상태에선 아직 로그인 안 됨", (await G.call("/api/auth/session")).data.signedIn === false && (await G.call("/api/home")).status === 401);
  r = await G.call("/api/auth/google/pending");
  check("임시 가입: 화면에 보일 이메일·이름", r.status === 200 && r.data.email === "owner@example.com" && r.data.name === "주인", r.data);
  check("callback 다시 쓰기(같은 state) 안 됨", /google=(state|expired)$/.test((await G.call(t.r.headers ? `/api/auth/google/callback?state=${t.auth.searchParams.get("state")}&code=zzz` : "", { csrf: false })).location));
  check("동의 없이 가입 마무리 안 됨(400)", (await G.call("/api/auth/google/signup", { method: "POST", body: { name: "주인", consent: { terms: true, privacy: true } } })).status === 400);
  check("가입 마무리는 CSRF 헤더 필요(403)", (await G.call("/api/auth/google/signup", { method: "POST", body: { name: "주인", consent }, csrf: false })).status === 403);
  r = await G.call("/api/auth/google/signup", { method: "POST", body: { name: "주인", consent, demo: false } });
  const sidC = r.setCookies.find(c => c.startsWith("atrium_sid=")) || "";
  check("동의 3개 받고 가입 → 세션 쿠키(HttpOnly · SameSite=Strict) · user.google", r.status === 200 && /HttpOnly/i.test(sidC) && /SameSite=Strict/i.test(sidC) && r.data.user.google?.email === "owner@example.com" && !r.data.user.hasPassword && r.data.user.passkeys === 0, r.data);
  const gUser = r.data.user.id;
  check("가입하면 내 저장소(App DO)도 생김", (await G.call("/api/home")).status === 200);
  check("임시 가입은 한 번만(같은 쿠키로 또 가입 안 됨)", (await browser(on.url).call("/api/auth/google/signup", { method: "POST", body: { name: "x", consent }, headers: { cookie: "atrium_gsu=" + "a".repeat(22) } })).status === 400);
  let acct = (await G.call("/api/auth/account")).data;
  check("계정: 동의 기록 3개", acct.consents.length === 3 && acct.user.google.email === "owner@example.com", acct);
  check("구글만 있는 사람은 구글 해제 못 함(409, 마지막 로그인 방법)", (await G.call("/api/auth/google/link", { method: "DELETE" })).status === 409);
  check("이미 연결된 사람이 또 연결 시작 → 409", (await G.call("/api/auth/google/link", { method: "POST" })).status === 409);
  check("내보내기에 구글 연결(이메일) 포함", (await G.call("/api/auth/export")).data.google?.[0]?.email === "owner@example.com");
  await G.call("/api/auth/logout", { method: "POST" });
  check("로그아웃하면 401", (await G.call("/api/home")).status === 401);

  // ---------- 같은 구글 계정으로 다시 → 바로 로그인 ----------
  const G2 = browser(on.url);
  t = await googleTrip(G2, on.url);
  check("연결된 구글 계정: 바로 로그인 → / 로, 세션 쿠키", t.r.status === 302 && t.hash === "#/" && G2.jar.has("atrium_sid") && !G2.jar.has("atrium_gsu"), t.hash);
  r = await G2.call("/api/auth/session");
  check("같은 사용자로 로그인됨", r.data.signedIn === true && r.data.user.id === gUser, r.data);
  check("계정: 로그인된 기기 1개 (로그아웃한 첫 기기는 빠짐)", (await G2.call("/api/auth/account")).data.sessions.length === 1);

  // ---------- 비밀번호 사용자가 구글 연결 · 해제 ----------
  const P = browser(on.url);
  await P.call("/api/auth/signup/password", { method: "POST", body: { name: "비번", login: "pwuser", password: "correct-horse-9", consent, demo: false } });
  check("연결 시작은 CSRF 헤더 필요(403)", (await P.call("/api/auth/google/link", { method: "POST", csrf: false })).status === 403);
  check("로그인 안 한 사람은 연결 못 함(401)", (await browser(on.url).call("/api/auth/google/link", { method: "POST" })).status === 401);
  r = await P.call("/api/auth/google/link", { method: "POST" });
  check("연결 시작 → 구글 주소(url) + state 쿠키", r.status === 200 && r.data.url?.startsWith(FAKE + "/auth?") && P.jar.has("atrium_gst"), r.data);
  t = await googleTrip(P, on.url, { startUrl: r.data.url, sub: "100000000000000000001" });
  check("다른 사람이 쓰는 구글 계정은 연결 안 됨(taken)", /#\/settings\/google\?google=taken$/.test(t.r.location), t.r.location);
  r = await P.call("/api/auth/google/link", { method: "POST" });
  t = await googleTrip(P, on.url, { startUrl: r.data.url, sub: "100000000000000000002", email: "pw@gmail.com" });
  check("연결됨 → /#/settings/google?google=linked", /#\/settings\/google\?google=linked$/.test(t.r.location), t.r.location);
  check("계정에 구글 이메일 표시", (await P.call("/api/auth/account")).data.user.google?.email === "pw@gmail.com");
  const P2 = browser(on.url);
  t = await googleTrip(P2, on.url, { sub: "100000000000000000002", email: "pw@gmail.com" });
  check("연결한 구글로 그 계정에 로그인", t.hash === "#/" && (await P2.call("/api/auth/session")).data.user?.name === "비번");
  check("비밀번호가 있으면 해제 가능", (await P.call("/api/auth/google/link", { method: "DELETE" })).status === 200 && (await P.call("/api/auth/account")).data.user.google === null);
  check("해제 뒤 없는 연결 해제 → 404", (await P.call("/api/auth/google/link", { method: "DELETE" })).status === 404);

  // ---------- 비밀값이 어디에도 안 보임 ----------
  check("client_secret 이 응답·주소·쿠키 어디에도 없음", ![B, X, G, G2, P, P2].some(c => c.bodies.some(s => s.includes(CLIENT_SECRET))));
  check("서버 로그에 client_secret · code_verifier 없음", !on.log().includes(CLIENT_SECRET) && !seen.some(s => on.log().includes(s.code_verifier)));

  // ---------- 탈퇴하면 구글 연결도 지움 ----------
  const D = browser(on.url);
  t = await googleTrip(D, on.url, { sub: "100000000000000000003", email: "del@gmail.com" });
  await D.call("/api/auth/google/signup", { method: "POST", body: { name: "지울사람", consent, demo: false } });
  check("탈퇴", (await D.call("/api/auth/delete", { method: "POST", body: { confirm: "탈퇴" } })).status === 200);
  t = await googleTrip(browser(on.url), on.url, { sub: "100000000000000000003", email: "del@gmail.com" });
  check("탈퇴한 구글 계정은 다시 오면 새 가입(임시)으로", t.hash === "#/google-signup", t.hash);
  await on.stop(); on = null;

  // ========== SIGNUP=closed: 새 가입 거절, 연결된 사람만 로그인 ==========
  on2 = await startGoogle({ dir, vars: { SIGNUP: "closed" } });
  const N = browser(on2.url);
  t = await googleTrip(N, on2.url, { sub: "100000000000000000009", email: "new@gmail.com" });
  check("가입 닫힘: 처음 온 구글 계정 거절(google=closed), 임시 가입도 없음", /#\/login\?google=closed$/.test(t.r.location) && !N.jar.has("atrium_gsu") && !N.jar.has("atrium_sid"), t.r.location);
  const E = browser(on2.url);
  t = await googleTrip(E, on2.url);
  check("가입 닫힘: 이미 연결된 사람은 로그인", t.hash === "#/" && (await E.call("/api/auth/session")).data.user?.id === gUser, t.hash);
} catch (e) {
  fail++; console.log("✗ 시험 도중 예외: " + (e && e.stack || e));
} finally {
  for (const s of [off, on, on2]) if (s) await s.stop();
  fake.close();
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
}
console.log(`\n구글: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
