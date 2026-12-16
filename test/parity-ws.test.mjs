// #26 실시간 시험: 주인 화면 /api/ws (세션) · 에이전트 /api/agent/ws (코드 헤더). 내용 없이 changed / wake 만. 롱폴링은 그대로.
import { startServer, client } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const open = (url, headers) => new Promise((res, rej) => {
  const ws = new WebSocket(url, { headers }); const got = [];
  ws.onmessage = (e) => got.push(JSON.parse(e.data));
  ws.onopen = () => res({ ws, got });
  ws.onerror = (e) => rej(new Error("ws error " + (e.message || "")));
});
const waitFor = async (got, fn, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = got.find(fn); if (v) return v; await sleep(100); } return null; };

const srv = await startServer();
const wsUrl = srv.url.replace(/^http/, "ws");
try {
  const O = client(srv.url);
  await O.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  const c = await O.call("/api/agents/connect", { method: "POST", body: { name: "Cue" } });
  const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
  const CODE = t.code;

  const owner = await open(`${wsUrl}/api/ws`, { cookie: O.cookie });
  check("주인 WebSocket 열림 + hello", !!(await waitFor(owner.got, m => m.type === "hello")), owner.got);
  const agent = await open(`${wsUrl}/api/agent/ws`, { "x-entry-code": CODE });
  check("에이전트 WebSocket 열림(코드 헤더) + hello", !!(await waitFor(agent.got, m => m.type === "hello")), agent.got);

  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Cue 오늘 일정 알려줘" } });
  const wake = await waitFor(agent.got, m => m.type === "wake");
  check("주인이 부르면 에이전트에 wake(내용 없음)", wake && wake.next === "GET /api/pending" && !JSON.stringify(wake).includes("일정"), agent.got);

  const pend = await fetch(`${srv.url}/api/pending`, { headers: { "x-entry-code": CODE } }).then(x => x.json());
  await fetch(`${srv.url}/api/messages`, { method: "POST", headers: { "x-entry-code": CODE, "content-type": "application/json" }, body: JSON.stringify({ replyTo: pend.messages[0].id, text: "오늘은 3시 회의가 있어요" }) });
  const ch = await waitFor(owner.got, m => m.type === "changed" && m.what.includes("message"));
  check("에이전트가 답하면 주인 화면에 changed(내용 없음)", ch && ch.what.includes("message") && !JSON.stringify(ch).includes("회의"), owner.got);

  agent.ws.send(JSON.stringify({ type: "ping" }));
  check("ping → pong", !!(await waitFor(agent.got, m => m.type === "pong")));

  const bad = await fetch(`${srv.url}/api/agent/ws`, { headers: { "x-entry-code": CODE } });
  check("Upgrade 없이 부르면 426", bad.status === 426, bad.status);
  let refused = false; try { await open(`${wsUrl}/api/agent/ws`, { "x-entry-code": "agt_abcdef12_" + "x".repeat(40) }); } catch { refused = true; }
  check("틀린 코드는 WebSocket 거절", refused);
  let refused2 = false; try { await open(`${wsUrl}/api/ws`, {}); } catch { refused2 = true; }
  check("세션 없으면 주인 WebSocket 거절", refused2);
  const lp = await fetch(`${srv.url}/api/agent/wait?timeout=1`, { headers: { "x-entry-code": CODE } });
  check("롱폴링(대체 길) 그대로", lp.status === 200);
  owner.ws.close(); agent.ws.close();
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop();
}
console.log(`\nws: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
