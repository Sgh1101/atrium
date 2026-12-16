// 체험 비서 시험: 가입하면 체험 비서 2명이 일반 채널·'체험 방'에 들어와 있고, 키 없이 답한다(Workers AI 대신 127.0.0.1 가짜 서버).
import http from "node:http";
import { startServer, client } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); } return null; };

let mode = "ok";
const ai = http.createServer((req, res) => {
  let b = ""; req.on("data", c => b += c).on("end", () => {
    res.writeHead(mode === "quota" ? 429 : 200, { "content-type": "application/json" });
    const role = b.includes("아라(체험)") ? "아라" : "모리";
    res.end(JSON.stringify({ choices: [{ message: { content: b.includes("연결 시험") ? "연결됐어요" : `${role}: 좋아요, 같이 정리해 볼게요.` } }] }));
  });
});
await new Promise(r => ai.listen(0, "127.0.0.1", r));

const srv = await startServer({ vars: { TRIAL_AGENTS: "1", TRIAL_AI_BASE: `http://127.0.0.1:${ai.address().port}/v1` } });
try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", demo: false, consent: { terms: true, privacy: true, age14: true } } });
  check("가입(빈 상태로 시작)", r.status === 200, r.data);
  r = await O.call("/api/agents");
  const trial = r.data.agents.filter(a => a.hosted?.trial);
  check("체험 비서 2명이 바로 있음(키 없음·권한 꺼짐)", trial.length === 2 && trial.every(a => a.status === "active" && a.grants.length === 0 && a.hosted.keyLast4 === "" && a.hosted.dailyCalls === 20), trial);
  r = await O.call("/api/rooms");
  const room = (r.data.rooms || []).find(x => x.name === "체험 방");
  check("'체험 방'에 두 비서", room && trial.every(a => (room.members || []).some(m => (m.agentId ?? m.id) === a.id)), r.data);
  const sys = (await O.call("/api/messages?channel=general")).data.messages;
  check("일반 채널에 안내 글", sys.some(m => m.author === "system" && m.text.includes("체험 비서")));

  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "이번 주말 계획 좀 같이 세워 줘" } });
  const got = await until(async () => (await O.call("/api/messages?channel=general")).data.messages.find(m => m.author === "agent" && trial.some(a => a.id === m.agentId)));
  check("키 없이 체험 비서가 답함", got && /정리해 볼게요/.test(got.text), got);
  r = await O.call(`/api/rooms/${encodeURIComponent(room.id)}/messages`, { method: "POST", body: { text: "@모두 토요일에 뭐 하면 좋을까?" } });
  const inRoom = await until(async () => { const d = (await O.call(`/api/rooms/${encodeURIComponent(room.id)}/messages`)).data; const ms = d.messages || d.items || []; return ms.filter(m => m.author === "agent").length >= 2 ? ms : null; });
  check("체험 방: 두 비서가 각각 답함", !!inRoom, inRoom?.slice?.(-3));

  check("체험 비서는 키·모델을 못 바꿈(400)", (await O.call(`/api/atrium/hosted/${trial[0].id}`, { method: "PATCH", body: { apiKey: "sk-xxxxxxxxxxxxxxxx" } })).status === 400);
  r = await O.call(`/api/atrium/hosted/${trial[0].id}`, { method: "PATCH", body: { dailyCalls: 999 } });
  check("체험 비서 한도는 체험 상한(20) 안에서만", r.data.agent.hosted.dailyCalls === 20, r.data.agent?.hosted);
  r = await O.call(`/api/atrium/hosted/${trial[0].id}/test`, { method: "POST", body: {} });
  check("체험 비서 연결 시험", r.data.ok === true, r.data);

  mode = "quota";
  await sleep(800);
  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: `@${trial[1].name} 하나 더` } });
  const q = await until(async () => { const a = (await O.call(`/api/agents/${trial[1].id}`)).data.agent; return a.hosted.state === "quota" ? a : null; });
  check("무료량이 다 되면 '체험 무료량' 안내(내 키로 연결 권함)", q && /체험 무료량/.test(q.hosted.stateMsg) && /API 키/.test(q.hosted.stateMsg), q?.hosted);
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop(); ai.close();
}
console.log(`\ntrial: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
