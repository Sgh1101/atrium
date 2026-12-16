// 1단계 HTTP 라우터. 기존 라우터(index.js 나 worker.js)에서 이렇게 붙인다:
//   const r = await handleAtrium(request, { service, isOwner: await 주인인지(request) });
//   if (r) return r;
// 주인 인증(패스키 등)은 바깥 라우터가 정해서 isOwner 로 넘긴다. 이 파일은 로그인 방식을 모른다.
// 에이전트는 X-Entry-Code 헤더(고정 입장 코드)로 들어온다.
import { SCOPES, scopesFor } from "./scopes.js";
import { PRESETS } from "./llm-adapter.js";
import { KINDS } from "./agents.js";

export const PREFIX = "/api/atrium/";
const MAX_BODY = 16 * 1024;

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}
const out = (r, extra = {}) => (r.ok ? json(r.status || 200, { ok: true, ...extra, ...strip(r) }) : json(r.status || 400, { ok: false, error: r.error }));
function strip(r) { const { ok, status, error, ...rest } = r; return rest; }

async function readJson(request) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > MAX_BODY) return { error: "본문이 너무 커요" };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: "본문이 너무 커요" };
  if (!text) return { body: {} };
  try {
    const body = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? { body } : { error: "JSON 객체를 보내 주세요" };
  } catch { return { error: "JSON 형식이 틀렸어요" }; }
}

export async function handleAtrium(request, { service, isOwner = false }) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (!p.startsWith(PREFIX)) return null;
  const parts = p.slice(PREFIX.length).split("/").filter(Boolean);
  const M = request.method.toUpperCase();
  let body = {};
  if (["POST", "PUT", "PATCH"].includes(M)) {
    const r = await readJson(request);
    if (r.error) return json(400, { ok: false, error: r.error });
    body = r.body;
  }

  // ---------- 에이전트 쪽 ----------
  if (parts[0] === "agent") {
    const agent = await service.identify(request.headers.get("x-entry-code") || "");
    if (!agent) return json(401, { ok: false, error: "입장 코드가 맞지 않아요" });
    if (parts[1] === "me" && M === "GET") {
      const v = await service.view(agent);
      return json(200, { ok: true, agent: { id: v.id, name: v.name, status: v.status, enabled: v.enabled, scopes: v.scopes } });
    }
    if (parts[1] === "reply" && M === "POST") return out(await service.agentReply(agent, body.text));
    if (parts[1] === "check" && M === "GET") {
      const g = service.gate(agent, url.searchParams.get("scope") || "");
      return json(200, { ok: true, scope: url.searchParams.get("scope"), allowed: g.ok, reason: g.ok ? null : g.error, code: g.ok ? 200 : g.status });
    }
    // 아직 없는 기능(일정·가계부·알림·공유): 권한 검사 후 1단계에서는 실행하지 않는다.
    if (parts[1] === "use" && parts[2]) {
      const g = service.gate(agent, parts[2]);
      if (!g.ok) return json(g.status, { ok: false, error: g.error });
      return json(200, { ok: true });
    }
    return json(404, { ok: false, error: "없는 주소예요" });
  }

  // ---------- 주인 쪽 ----------
  if (!isOwner) return json(401, { ok: false, error: "로그인이 필요해요" });

  if (parts[0] === "meta" && M === "GET") return json(200, { ok: true, scopes: scopesFor(service.scopeOpts), presets: PRESETS, kinds: KINDS });
  if (parts[0] === "legacy" && parts[1] === "import" && M === "POST") {
    const made = await service.importLegacy();
    return json(200, { ok: true, imported: made.length });
  }
  if (parts[0] !== "agents") return json(404, { ok: false, error: "없는 주소예요" });

  if (parts.length === 1) {
    if (M === "GET") return json(200, { ok: true, agents: await service.list() });
    if (M === "POST") return out(await service.create(body));
    return json(405, { ok: false, error: "허용되지 않는 요청이에요" });
  }
  const id = parts[1];
  const sub = parts[2] || "";
  if (!sub) {
    if (M === "GET") {
      const a = await service.get(id);
      return a ? json(200, { ok: true, agent: await service.view(a) }) : json(404, { ok: false, error: "없는 에이전트예요" });
    }
    if (M === "PATCH") return out(await service.update(id, body));
  }
  if (sub === "scopes" && M === "PUT") return out(await service.setScopes(id, body.scopes ?? body));
  if (sub === "code" && M === "POST") return out(await service.rotateCode(id));
  if (sub === "revoke" && M === "POST") return out(await service.revoke(id));
  if (sub === "webhook" && M === "PUT") return out(await service.setWebhook(id, body));
  if (sub === "webhook" && M === "DELETE") return out(await service.clearWebhook(id));
  if (sub === "wake" && M === "POST") return out(await service.wake(id));
  if (sub === "apikey" && M === "PUT") return out(await service.setApiKey(id, body));
  if (sub === "chat" && M === "POST") return out(await service.chat(id, body.text));
  if (sub === "chat" && M === "GET") {
    if (!(await service.get(id))) return json(404, { ok: false, error: "없는 에이전트예요" });
    return json(200, { ok: true, messages: await service.history(id, Number(url.searchParams.get("limit")) || 30) });
  }
  return json(404, { ok: false, error: "없는 주소예요" });
}
