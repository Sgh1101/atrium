// 진입점 (Worker). 길 나누기:
//   /api/auth/*        → Auth DO (가입·로그인·세션·동의)               · 사람(화면)만, CSRF 헤더 필수
//   /api/connect       → 연결 코드 → 그 사용자의 App DO              · 에이전트(서버)용, GET·POST 둘 다
//   에이전트 코드가 붙은 요청 → 코드 앞의 사용자 id → 그 사용자의 App DO      · /api/agent/* 와 chattttt 식 짧은 길(/api/pending·/api/send…)
//   /api/*             → 세션 확인 → 그 사용자의 App DO               · 사람(화면)만, CSRF 헤더 필수
//   그 밖              → public/ 화면 파일
import { App } from "./app.js";
import { Auth } from "./auth.js";
import { sha256hex } from "./lib/crypto.js";
export { App, Auth };

const INTERNAL = ["x-atrium-internal", "x-atrium-user", "x-atrium-name", "x-atrium-ip", "x-atrium-new-user", "x-atrium-agent-token", "x-atrium-device-token", "x-atrium-code-via", "x-atrium-from", "x-atrium-from-name"];
const SEC = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": "default-src 'none'; frame-ancestors 'none'" };
const secure = (res) => { if (res.status === 101 || res.webSocket) return res; const r = new Response(res.body, res); for (const [k, v] of Object.entries(SEC)) r.headers.set(k, v); r.headers.delete("x-atrium-new-user"); return r; };
const err = (msg, status) => secure(Response.json({ error: msg }, { status }));
const authStub = (env) => env.AUTH.get(env.AUTH.idFromName("auth"));
const appStub = (env, uid) => env.APP.get(env.APP.idFromName("user:" + uid));
const internal = (stub, path, body, headers = {}) => stub.fetch(new Request("https://atrium.internal" + path, { method: "POST", headers: { "x-atrium-internal": "1", "content-type": "application/json", ...headers }, body: JSON.stringify(body || {}) }));
export const normCode = (c) => { const s = String(c || "").toUpperCase().replace(/[^0-9A-Z]/g, ""); return /^[2-9A-HJ-NP-Z]{8}$/.test(s) ? s : null; };

// chattttt 허브에서 봇들이 이미 쓰는 짧은 길 → Atrium 에이전트 길 (에이전트 코드가 붙어 있을 때만)
const COMPAT_MAP = { "/api/pending": "/api/agent/pending", "/api/send": "/api/agent/send", "/api/messages": "/api/agent/messages", "/api/me": "/api/agent/me",
  "/api/rules": "/api/agent/rules", "/api/webhook": "/api/agent/webhook", "/api/webhook/set": "/api/agent/webhook/set", "/api/webhook/clear": "/api/agent/webhook/clear",
  "/api/events": "/api/agent/events", "/api/events/add": "/api/agent/events/add", "/api/tasks": "/api/agent/tasks",
  // parity:agentapi — 기존 허브 짧은 길 (없는 길은 /api/agent/... 에서 404)
  "/api/check": "/api/agent/me", "/api/inbox": "/api/agent/inbox-msgs", "/api/history": "/api/agent/history", "/api/wait": "/api/agent/wait",
  "/api/agents": "/api/agent/agents", "/api/agents/update": "/api/agent/profile-update", "/api/channels": "/api/agent/channels", "/api/notice": "/api/agent/notice",
  "/api/dm": "/api/agent/dm", "/api/rooms": "/api/agent/rooms", "/api/rooms/create": "/api/agent/rooms/create", "/api/rooms/rename": "/api/agent/rooms/rename", "/api/rooms/members": "/api/agent/rooms/members",
  "/api/approvals": "/api/agent/approvals", "/api/approvals/create": "/api/agent/approvals/create", "/api/approvals/decide": "/api/agent/approvals/decide",
  "/api/debates": "/api/agent/debates", "/api/ranks": "/api/agent/ranks" };
// 정규식 길(/api/messages/:id, /api/rooms/:id/…, /api/approvals/:id/…, /api/debates/:id…, /api/dm/…)은 앞부분만 /api/agent/ 로 바꾼다 (COMPAT[p] 로 찾을 때 함께)
const COMPAT = new Proxy(COMPAT_MAP, { get: (t, k) => typeof k !== "string" ? undefined : Object.hasOwn(t, k) ? t[k] : /^\/api\/(messages|rooms|approvals|debates|dm)\/[^/]+/.test(k) ? "/api/agent/" + k.slice(5) : undefined });
// 에이전트 코드: Authorization: Bearer · X-Entry-Code(chattttt 와 같음) · X-Agent-Code · ?k= (GET 만 되는 에이전트)
// 기존 허브 봇의 고정 입장 코드(agt_ 로 시작하지 않음)는 ATRIUM_LEGACY_USER 가 정해져 있을 때만 그 사용자에게 보낸다(1단계, 클로드1).
function agentCode(req, url, env = {}) {
  const m = /^Bearer\s+(agt_\S+)$/.exec(req.headers.get("authorization") || "");
  const c = ((m && m[1]) || req.headers.get("x-entry-code") || req.headers.get("x-agent-code") || url.searchParams.get("k") || "").trim();
  if (c.startsWith("agt_")) return c;
  if (env.ATRIUM_LEGACY_USER && /^[\x21-\x7e]{12,200}$/.test(c)) return c;
  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), M = req.method;
    let p = url.pathname;
    if (p === "/mcp") { // MCP 서버(src/mcp.js): POST 만, 다른 사이트(브라우저)에서 온 요청 거절, 코드는 헤더로만
      if (M !== "POST") return secure(new Response(null, { status: 405, headers: { allow: "POST" } }));
      const o = req.headers.get("origin"); if (o && o !== url.origin) return err("다른 사이트에서 온 요청은 받지 않아요", 403);
      if (url.searchParams.has("k")) return err("MCP 에서는 코드를 주소에 넣지 말고 Authorization: Bearer 헤더로 보내 주세요", 400);
      if (!agentCode(req, url, env)) return secure(new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "에이전트 코드가 필요해요: Authorization: Bearer agt_…" } }), { status: 401, headers: { "content-type": "application/json; charset=utf-8", "www-authenticate": 'Bearer realm="atrium"' } }));
      p = "/api/agent/mcp";
    }
    if (!p.startsWith("/api/")) return env.ASSETS.fetch(req);
    const ip = req.headers.get("cf-connecting-ip") || "local";
    const headers = new Headers(req.headers);
    for (const h of INTERNAL) headers.delete(h); // 바깥에서 보낸 내부 헤더는 버린다
    headers.set("x-atrium-ip", ip);
    const mutating = M !== "GET" && M !== "HEAD";
    const body = mutating ? await req.text() : undefined;
    if (body && body.length > 64 * 1024) return err("보낸 내용이 너무 커요", 413);

    // ---------- 운영자(관리 토큰) : ATRIUM_ADMIN_TOKEN 이 없으면 이 길은 없다(404). 쿠키·에이전트 코드와 섞지 않는다 ----------
    if (p.startsWith("/api/admin/")) {
      if (!env.ATRIUM_ADMIN_TOKEN || String(env.ATRIUM_ADMIN_TOKEN).length < 32) return err("없는 API 예요", 404);
      const tok = (/^Bearer\s+(\S+)$/.exec(req.headers.get("authorization") || "") || [])[1] || "";
      if ((await sha256hex("admin:" + tok)) !== (await sha256hex("admin:" + env.ATRIUM_ADMIN_TOKEN))) return err("관리 토큰이 맞지 않아요", 401);
      let b = {}; try { b = JSON.parse(body || "{}"); } catch { return err("JSON 본문이 잘못됐어요", 400); }
      if (p === "/api/admin/users" && M === "GET") return secure(await internal(authStub(env), "/internal/admin/users", {}));
      if (p === "/api/admin/rekey" && M === "POST") { // 키 교체(docs/KEY-ROTATION.md): ATRIUM_KEY_SECRET_NEXT 를 넣은 뒤 부르면 모든 사용자의 호스트형 키를 새 키로 다시 잠근다
        const list = await (await internal(authStub(env), "/internal/admin/users", {})).json();
        const sum = { users: 0, rekeyed: 0, alreadyNew: 0, failed: 0, hooks: { resealed: 0, failed: 0 } };
        for (const u of list.users || []) {
          const r = await internal(appStub(env, u.id), "/internal/rekey", {}, { "x-atrium-user": u.id });
          if (!r.ok) continue; const x = await r.json(); sum.users++; sum.rekeyed += x.rekeyed || 0; sum.alreadyNew += x.alreadyNew || 0; sum.failed += x.failed || 0;
          sum.hooks.resealed += x.hooks?.resealed || 0; sum.hooks.failed += x.hooks?.failed || 0;
        }
        return secure(Response.json({ ...sum, next: !!env.ATRIUM_KEY_SECRET_NEXT, note: sum.failed ? "풀지 못한 키가 있어요(그 사용자는 키를 다시 넣어야 해요)" : "끝나면 ATRIUM_KEY_SECRET 을 새 값으로 바꾸고 ATRIUM_KEY_SECRET_NEXT 를 지우세요" }));
      }
      if (p === "/api/admin/reports" && M === "GET") return secure(await internal(authStub(env), "/internal/admin/reports", { status: url.searchParams.get("status") || "open" })); // [클로드1] L-11
      if (p === "/api/admin/reports/resolve" && M === "POST") return secure(await internal(authStub(env), "/internal/admin/reports/resolve", b));
      const legacy = { "/api/admin/legacy/agents": "POST", "/api/admin/legacy/messages": "POST", "/api/admin/legacy/stats": "GET" };
      if (legacy[p] === M) {
        if (!env.ATRIUM_LEGACY_USER) return err("ATRIUM_LEGACY_USER 가 아직 없어요", 409);
        const uid = env.ATRIUM_LEGACY_USER;
        return secure(await internal(appStub(env, uid), p.replace("/api/admin/", "/internal/"), b, { "x-atrium-user": uid }));
      }
      return err("없는 API 예요", 404);
    }

    // ---------- 에이전트(서버 대 서버): 쿠키를 쓰지 않아 CSRF 걱정 없음. 코드로 확인 ----------
    if (p === "/api/connect" && (M === "POST" || M === "GET")) {
      let b = {}; try { b = JSON.parse(body || "{}"); } catch {}
      const code = normCode(b.code ?? url.searchParams.get("code"));
      if (!code) return err("연결 코드는 8자리예요 (예: 7KQ2-MXPA)", 400);
      const hash = await sha256hex("connect:" + code);
      const r = await internal(authStub(env), "/internal/connect/resolve", { hash }, { "x-atrium-ip": ip });
      if (!r.ok) return secure(r);
      const { userId } = await r.json();
      return secure(await internal(appStub(env, userId), "/internal/connect", { hash, name: b.name ?? url.searchParams.get("name"), origin: url.origin }, { "x-atrium-user": userId }));
    }
    const code = agentCode(req, url, env);
    if (p.startsWith("/api/agent/") || (code && COMPAT[p])) {
      if (!code) return err("에이전트 코드가 없어요 (X-Entry-Code 헤더, Authorization: Bearer, 또는 ?k=)", 401);
      const m = /^agt_([a-z0-9]{6,16})_[A-Za-z0-9_-]{20,}$/.exec(code) || (!code.startsWith("agt_") && env.ATRIUM_LEGACY_USER ? [code, env.ATRIUM_LEGACY_USER] : null);
      if (!m) return err("에이전트 코드 모양이 달라요", 401);
      if (COMPAT[p]) p = COMPAT[p];
      const viaUrl = url.searchParams.has("k") && !/^Bearer\s+agt_/.test(req.headers.get("authorization") || "") && !req.headers.get("x-entry-code") && !req.headers.get("x-agent-code");
      const until = env.URL_SECRET_UNTIL || "2027-03-01"; // 옛 에이전트 유예: 이 날(KST)부터 주소에 실은 코드는 거절
      if (viaUrl && Date.now() >= Date.parse(until + "T00:00:00+09:00")) return err("에이전트 코드를 주소(?k=)로 보내는 옛 방식은 끝났어요. X-Entry-Code 또는 Authorization: Bearer 헤더로 보내 주세요", 400);
      headers.set("x-atrium-user", m[1]); // App DO 가 코드 해시로 다시 확인한다
      headers.set("x-atrium-agent-token", code);
      if (viaUrl) headers.set("x-atrium-code-via", "query"); else headers.delete("x-atrium-code-via");
      url.searchParams.delete("k"); // 코드는 헤더로만 넘기고 주소에서는 뺀다
      const res = secure(await appStub(env, m[1]).fetch(new Request(url.origin + p + url.search, { method: M, headers, body })));
      if (viaUrl && res.status !== 101) { // 유예 기간 안내(응답 헤더): 주소에 코드를 싣지 마세요
        const h2 = new Headers(res.headers); h2.set("deprecation", "true"); h2.set("sunset", new Date(Date.parse(until + "T00:00:00+09:00")).toUTCString());
        h2.set("warning", `299 atrium "agent code in URL (?k=) works only until ${until}; send it in the X-Entry-Code header"`); // 헤더는 ASCII 만
        return new Response(res.body, { status: res.status, headers: h2 });
      }
      return res;
    }

    // parity:account — 기기 코드(시계 등): dev_<사용자id>_<무작위>. /api/watch* 만 되고, 코드는 그 사용자의 App DO 가 해시로 다시 확인한다
    headers.delete("x-atrium-device-token");
    {
      const dm = /^Bearer\s+(dev_\S+)$/.exec(req.headers.get("authorization") || "");
      const dc = ((dm && dm[1]) || req.headers.get("x-device-code") || "").trim();
      if (dc) {
        const du = /^dev_([a-z0-9]{6,16})_[A-Za-z0-9_-]{30,}$/.exec(dc);
        if (!du) return err("기기 코드 모양이 달라요", 401);
        if (p !== "/api/watch" && !p.startsWith("/api/watch/")) return err("기기 코드로는 /api/watch 만 쓸 수 있어요", 403);
        headers.set("x-atrium-user", du[1]);
        headers.set("x-atrium-device-token", dc);
        headers.delete("cookie");
        return secure(await appStub(env, du[1]).fetch(new Request(url.origin + p + url.search, { method: M, headers, body })));
      }
    }
    // parity:account 끝
    // ---------- 사람(화면): 바꾸는 요청은 앱 화면에서만 ----------
    if (mutating) {
      if (req.headers.get("x-requested-with") !== "atrium") return err("앱 화면에서 보낸 요청이 아니에요", 403);
      const o = req.headers.get("origin");
      if (o && o !== url.origin) return err("다른 사이트에서 온 요청은 받지 않아요", 403);
    }
    const to = (stub) => stub.fetch(new Request(req.url, { method: M, headers, body, redirect: "manual" })); // 구글 로그인 302 를 DO 안에서 따라가지 않게
    const session = async () => { const r = await internal(authStub(env), "/internal/session", { cookie: req.headers.get("cookie") || "" }); return r.ok ? r.json() : null; };

    if (p.startsWith("/api/auth/")) {
      if (p === "/api/auth/delete" && M === "POST") { // 탈퇴: 사용자 데이터를 먼저 지우고 계정을 지운다
        let b = {}; try { b = JSON.parse(body || "{}"); } catch {}
        if (b.confirm !== "탈퇴") return err('확인을 위해 "탈퇴"라고 적어 주세요', 400);
        const s = await session(); if (!s) return err("다시 로그인해 주세요", 401);
        const d = await internal(appStub(env, s.userId), "/internal/delete-all", {}, { "x-atrium-user": s.userId });
        if (!d.ok) return err("데이터를 지우지 못했어요. 다시 해 주세요", 500);
      }
      const res = await to(authStub(env));
      const nu = res.headers.get("x-atrium-new-user");
      if (nu) { const u = JSON.parse(nu); await internal(appStub(env, u.id), "/internal/init", { userId: u.id, name: u.name, demo: u.demo }, { "x-atrium-user": u.id }); }
      return secure(res);
    }
    const s = await session();
    if (!s) return err("다시 로그인해 주세요", 401);
    if (p === "/api/friends/accept" && M === "POST") { // 친구 코드 넣기: 코드 주인과 나, 두 계정에 서로를 친구로 (parity:friends)
      let b = {}; try { b = JSON.parse(body || "{}"); } catch {}
      const fc = normCode(b.code); if (!fc) return err("친구 코드는 8자리예요 (예: 7KQ2-MXPA)", 400);
      const r = await internal(authStub(env), "/internal/friend/resolve", { hash: await sha256hex("friend:" + fc), self: s.userId }, { "x-atrium-ip": ip });
      if (!r.ok) return secure(r);
      const { userId } = await r.json();
      if (userId === s.userId) return err("내 친구 코드예요. 친구에게 보내 주세요", 400);
      const theirs = await internal(appStub(env, userId), "/internal/friend/add", {}, { "x-atrium-user": userId, "x-atrium-from": s.userId, "x-atrium-from-name": encodeURIComponent(s.name) });
      if (!theirs.ok) return secure(theirs);
      const ownerName = (await theirs.json()).me || "친구";
      const mine = await internal(appStub(env, s.userId), "/internal/friend/add", { name: ownerName }, { "x-atrium-user": s.userId, "x-atrium-from": userId });
      return secure(new Response(mine.body, { status: mine.ok ? 201 : mine.status, headers: mine.headers }));
    }
    if (p === "/api/reports" && M === "POST") { // [클로드1] L-11 AI 답 신고: 내 DO 에서 그 글을 떠서 → 운영자 목록(auth DO)에 넣는다
      let b = {}; try { b = JSON.parse(body || "{}"); } catch { return err("JSON 본문이 잘못됐어요", 400); }
      const snap = await internal(appStub(env, s.userId), "/internal/report/snapshot", { place: b.place, id: b.id }, { "x-atrium-user": s.userId });
      if (!snap.ok) return secure(snap);
      return secure(await internal(authStub(env), "/internal/report/add", { ...(await snap.json()), userId: s.userId, reason: b.reason, note: b.note }));
    }
    headers.set("x-atrium-user", s.userId);
    headers.set("x-atrium-name", encodeURIComponent(s.name));
    return secure(await to(appStub(env, s.userId)));
  },
};
