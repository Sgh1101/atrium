// examples/instinct/bridge.mjs 시험: 로컬 서버에 연결 → 대화·개인톡·단톡에 답하고, 결재에는 답하지 않는지
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startServer, client, agentClient } from "./server.mjs";

const BRIDGE = fileURLToPath(new URL("../examples/instinct/bridge.mjs", import.meta.url));
const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const bridge = (env) => spawnSync(process.execPath, [BRIDGE], { env: { ...process.env, ATRIUM_URL: srv.url, ...env }, encoding: "utf8", timeout: 60000 });

try {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "[테스트] 주인", login: "bridgeowner", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: false } });
  check("가입", r.status === 200, r.data);

  // 1) 연결 코드 → 다리로 연결
  const c = await A.call("/api/agents/connect", { method: "POST", body: { name: "Instinct" } });
  let out = bridge({ CONNECT_CODE: c.data.code });
  const code = (/(agt_[A-Za-z0-9_-]+)/.exec(out.stdout) || [])[1];
  check("CONNECT_CODE → 연결되고 agt_ 코드를 한 번 보여 줌", out.status === 0 && /연결됐어요: Instinct/.test(out.stdout) && !!code, out.stdout + out.stderr);
  const me = (await agentClient(srv.url, code)("/api/me")).data;
  check("그 코드로 에이전트 길이 열림(이름 Instinct)", me.name === "Instinct", me);
  const agentId = c.data.agent.id;

  // 2) 할 일 만들기: 대화 · 개인톡 · 단톡
  r = await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Instinct [테스트] 내일 일정 알려줘" } });
  check("대화 글", r.status === 201, r.data);
  r = await A.call("/api/dm", { method: "POST", body: { to: "Instinct", text: "[테스트] 개인톡 확인" } });
  check("개인톡 글", r.status === 201, r.data);
  r = await A.call("/api/rooms", { method: "POST", body: { name: "[테스트] 여행", members: [agentId] } });
  const room = r.data.room;
  r = await A.call(`/api/rooms/${room.id}/messages`, { method: "POST", body: { text: "@Instinct [테스트] 단톡 확인" } });
  check("단톡 글", r.status === 201, r.data);
  const before = (await agentClient(srv.url, code)("/api/pending")).data.messages;
  check("다리가 돌기 전: 대화·개인톡·단톡이 할 일에 있음", ["message", "dm", "room"].every(t => before.some(m => m.type === t)), before.map(m => m.type));

  // 3) 한 번 돌리기
  out = bridge({ ATRIUM_CODE: code, ONCE: "1" });
  check("ONCE=1 → 한 번 돌고 끝남, 실패 없음", out.status === 0 && !/실패/.test(out.stderr + out.stdout), out.stdout + out.stderr);

  const general = (await A.call("/api/messages?channel=general")).data.messages;
  check("대화: Instinct 답이 general 에", general.some(m => /글을 받았어요/.test(m.text) && /내일 일정/.test(m.text) && m.author !== "owner"), general.slice(-3));
  const dm = (await A.call("/api/dm?with=Instinct")).data.messages;
  check("개인톡: Instinct 답이 개인톡에(대화 채널 아님)", dm.some(m => /개인톡 확인/.test(m.text) && /글을 받았어요/.test(m.text)) && !general.some(m => /개인톡 확인/.test(m.text)), dm);
  const rm = (await A.call(`/api/rooms/${room.id}/messages`)).data.messages;
  check("단톡: Instinct 답이 그 단톡에", rm.some(m => /단톡 확인/.test(m.text) && /글을 받았어요/.test(m.text)) && !general.some(m => /단톡 확인/.test(m.text)), rm);
  const after = (await agentClient(srv.url, code)("/api/pending")).data.messages;
  check("다 답한 뒤 할 일 없음", after.length === 0, after);

  out = bridge({ ATRIUM_CODE: code, ONCE: "1" });
  const general2 = (await A.call("/api/messages?channel=general")).data.messages;
  check("다시 돌려도 같은 글에 두 번 답하지 않음", out.status === 0 && general2.length === general.length, general2.length - general.length);

  // 4) 주소 검사
  out = spawnSync(process.execPath, [BRIDGE], { env: { ...process.env, ATRIUM_URL: "http://example.com", ATRIUM_CODE: code }, encoding: "utf8", timeout: 20000 });
  check("https 아닌 바깥 주소는 거절", out.status === 1 && /https/.test(out.stderr), out.stderr);
} catch (e) {
  fail++; console.log("✗ 예외:", e.stack);
} finally {
  await srv.stop();
}
console.log(`\ninstinct-bridge: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
