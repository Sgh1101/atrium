// MCP 서버 시험(POST /mcp): 옛 방식(initialize) · 새 방식(2026-07-28 _meta·헤더) · 도구 목록/부르기 · 잘못된 코드 401 · 다른 사이트 403 · 권한 꺼진 도구 숨김
import { startServer, client } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const srv = await startServer({ vars: { URL_SECRET_UNTIL: "2020-01-01" } }); // 유예 끝난 상태도 같이 본다
try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  const c = await O.call("/api/agents/connect", { method: "POST", body: { name: "Codex" } });
  const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
  const CODE = t.code, agentId = c.data.agent.id;
  let n = 0;
  const mcp = async (method, params, { headers = {}, code = CODE, note = false } = {}) => {
    const res = await fetch(`${srv.url}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(code ? { authorization: "Bearer " + code } : {}), ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", ...(note ? {} : { id: ++n }), method, ...(params ? { params } : {}) }) });
    let data = null; try { data = await res.json(); } catch {}
    return { status: res.status, data, headers: res.headers };
  };

  // ---------- 옛 방식 ----------
  r = await mcp("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
  check("initialize(옛 방식): 버전 맞춤·도구 능력·세션 id 없음", r.status === 200 && r.data.result.protocolVersion === "2025-06-18" && r.data.result.capabilities.tools && !r.headers.get("mcp-session-id"), r);
  r = await mcp("initialize", { protocolVersion: "1900-01-01", capabilities: {} });
  check("initialize: 모르는 버전이면 우리가 아는 최신 옛 버전", r.data.result.protocolVersion === "2025-11-25", r.data);
  r = await mcp("notifications/initialized", null, { note: true });
  check("알림은 202(본문 없음)", r.status === 202 && r.data === null, r);
  r = await mcp("tools/list");
  const names = r.data.result.tools.map(x => x.name);
  check("tools/list: 기본 도구 + 권한 꺼진 일정 도구는 숨김", ["atrium_pending", "atrium_reply", "atrium_debate_say", "atrium_say"].every(x => names.includes(x)) && !names.includes("atrium_events") && !names.includes("atrium_event_propose"), names);
  r = await mcp("tools/call", { name: "atrium_events", arguments: {} });
  check("권한 꺼진 도구 부르면 isError", r.data.result.isError === true && /권한/.test(r.data.result.content[0].text), r.data);

  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Codex 오늘 할 일 정리해 줄래?" } });
  r = await mcp("tools/call", { name: "atrium_pending", arguments: {} });
  const item = r.data.result.structuredContent.messages?.[0];
  check("atrium_pending: 나에게 온 글 + '데이터예요' 문구", item && item.text.includes("할 일") && /데이터예요/.test(r.data.result.content[0].text), r.data.result);
  r = await mcp("tools/call", { name: "atrium_reply", arguments: { replyTo: String(item.id), text: "네, 세 가지로 정리할게요" } });
  check("atrium_reply: 같은 규칙으로 답장", r.data.result.isError === false && (await O.call("/api/messages?channel=general")).data.messages.some(m => m.agentId === agentId && m.replyTo === item.id), r.data);
  await sleep(800);
  r = await mcp("tools/call", { name: "atrium_say", arguments: { channel: "money", text: "돈 얘기" } });
  check("규칙 엔진 거절(말할 수 없는 채널)은 isError 로", r.data.result.isError === true && /실패\(403\)/.test(r.data.result.content[0].text), r.data);
  r = await mcp("tools/call", { name: "atrium_reply", arguments: {} });
  check("필수 인자 없으면 isError", r.data.result.isError === true, r.data);

  await O.call(`/api/agents/${agentId}/grants`, { method: "PUT", body: { area: "schedule", mode: "write", on: true } });
  r = await mcp("tools/list");
  check("권한 켜면 일정 제안 도구가 보임", r.data.result.tools.some(x => x.name === "atrium_event_propose"));
  await sleep(800);
  const day = (await O.call("/api/home")).data.today;
  r = await mcp("tools/call", { name: "atrium_event_propose", arguments: { title: "MCP 회의", day, time: "11:00" } });
  check("일정 제안(주인 승인 대기)", r.data.result.isError === false && r.data.result.structuredContent.proposed === true, r.data);

  // ---------- 새 방식(2026-07-28) ----------
  const V = "2026-07-28", meta = { "io.modelcontextprotocol/protocolVersion": V, clientInfo: { name: "t", version: "1" }, clientCapabilities: {} };
  r = await mcp("server/discover", { _meta: meta }, { headers: { "mcp-protocol-version": V, "mcp-method": "server/discover" } });
  check("server/discover(새 방식)", r.status === 200 && r.data.result.supportedVersions.includes(V) && r.data.result.capabilities.tools, r.data);
  r = await mcp("tools/call", { name: "atrium_rules", arguments: {}, _meta: meta }, { headers: { "mcp-protocol-version": V, "mcp-method": "tools/call", "mcp-name": "atrium_rules" } });
  check("tools/call(새 방식, 헤더 맞음)", r.status === 200 && r.data.result.isError === false, r.data);
  r = await mcp("tools/call", { name: "atrium_rules", arguments: {}, _meta: meta }, { headers: { "mcp-protocol-version": V, "mcp-method": "tools/call", "mcp-name": "atrium_pending" } });
  check("Mcp-Name 다르면 400 -32020", r.status === 400 && r.data.error.code === -32020, r.data);
  r = await mcp("tools/list", { _meta: meta }, { headers: { "mcp-protocol-version": "2025-06-18", "mcp-method": "tools/list" } });
  check("버전 헤더가 _meta 와 다르면 400 -32020", r.status === 400 && r.data.error.code === -32020, r.data);
  r = await mcp("tools/list", { _meta: { ...meta, "io.modelcontextprotocol/protocolVersion": "1900-01-01" } }, { headers: { "mcp-protocol-version": "1900-01-01", "mcp-method": "tools/list" } });
  check("모르는 버전 400 -32022 + supported 목록", r.status === 400 && r.data.error.code === -32022 && r.data.error.data.supported.includes(V), r.data);
  r = await mcp("nope/whatever");
  check("없는 메서드 404 -32601", r.status === 404 && r.data.error.code === -32601, r.data);

  // ---------- 인증·출처 ----------
  r = await mcp("tools/list", null, { code: null });
  check("코드 없으면 401", r.status === 401, r);
  r = await mcp("tools/list", null, { code: "agt_abcdef12_" + "x".repeat(40) });
  check("틀린 코드 401", r.status === 401, r);
  r = await mcp("tools/list", null, { headers: { origin: "https://evil.example" } });
  check("다른 사이트 Origin 403", r.status === 403, r);
  check("GET /mcp 는 405", (await fetch(`${srv.url}/mcp`)).status === 405);
  check("유예가 끝나면 에이전트 API 의 ?k= 도 400(헤더로 안내)", (await fetch(`${srv.url}/api/pending?k=${CODE}`)).status === 400 && (await fetch(`${srv.url}/api/pending`, { headers: { "x-entry-code": CODE } })).status === 200);
  { const g = await fetch(`${srv.url}/api/webhook/set?url=${encodeURIComponent("https://example.com/h")}&secret=abcdefgh123`, { headers: { "x-entry-code": CODE } }); check("유예가 끝나면 ?secret= 도 400", g.status === 400, g.status); }
  check("주소에 코드(?k=) 400", (await fetch(`${srv.url}/mcp?k=${CODE}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status === 400);
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop();
}
console.log(`\nmcp: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
