// 호스트형 에이전트 시험: 키 암호문 저장·끝 4자리만, 연결 시험, 서버가 대신 답함(채널·토론), NO_REPLY, 하루 한도, 키 오류, 해제 시 키 삭제.
// 진짜 AI 회사는 부르지 않는다: 127.0.0.1 의 가짜 OpenAI 형식 서버(HOOK_ALLOW_LOCAL=1 시험에서만 허용).
import http from "node:http";
import { startServer, client, agentClient } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); } return null; };

const KEY = "sk-test-hosted-ABCDEFGHIJKLMNOP1234";
const calls = [];
let mode = "ok";
const llm = http.createServer((req, res) => {
  let body = ""; req.on("data", c => body += c).on("end", () => {
    const auth = req.headers.authorization || "";
    calls.push({ url: req.url, auth, body });
    const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (auth !== "Bearer " + KEY || mode === "badkey") return send(401, { error: { message: "invalid key " + auth } });
    if (req.url.endsWith("/models")) return send(200, { data: [{ id: "mock-1" }, { id: "mock-2" }] });
    let msgs = []; try { msgs = JSON.parse(body).messages || []; } catch {}
    const user = msgs.at(-1)?.content || "";
    const text = mode === "noreply" ? "NO_REPLY" : user.includes("연결 시험") ? "연결됐어요" : user.includes("토론 주제") ? "찬성합니다. 시간을 아껴요." : `가짜 답: ${user.includes("점심") ? "점심은 김밥" : "알겠어요"}`;
    send(200, { choices: [{ message: { role: "assistant", content: text } }] });
  });
});
await new Promise(r => llm.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${llm.address().port}/v1`;

const OLD = "test-key-secret-0123456789abcdef", NEW = "next-key-secret-fedcba9876543210", ADMIN = "admin-token-for-test-0123456789abcdef";
let srv = await startServer({ keep: true, vars: { ATRIUM_KEY_SECRET: OLD } });
let rot = null;
try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  check("가입", r.status === 200, r.data);

  r = await O.call("/api/atrium/hosted/presets");
  check("프리셋: 키 입력형만(gemini·anthropic·custom-openai)", r.status === 200 && ["gemini", "anthropic", "custom-openai"].every(id => r.data.presets.some(p => p.id === id)) && !r.data.presets.some(p => p.id === "claude-code") && r.data.defaults.dailyCalls === 200 && r.data.defaults.dailyTokens === 200000, r.data);
  const cfg = { presetId: "custom-openai", baseUrl: BASE, model: "mock-1" };
  r = await O.call("/api/atrium/hosted/test", { method: "POST", body: { ...cfg, apiKey: "sk-wrong-key-123456789" } });
  check("연결 시험: 틀린 키 → 원인과 할 일", r.status === 200 && r.data.ok === false && r.data.error.includes("키가 맞지 않아요") && !JSON.stringify(r.data).includes("sk-wrong"), r.data);
  r = await O.call("/api/atrium/hosted/test", { method: "POST", body: { ...cfg, apiKey: KEY } });
  check("연결 시험: 성공(응답 시간·한 줄)", r.data.ok === true && r.data.sample === "연결됐어요" && typeof r.data.ms === "number", r.data);
  r = await O.call("/api/atrium/hosted/models", { method: "POST", body: { ...cfg, apiKey: KEY } });
  check("모델 목록", r.data.ok && r.data.models.join() === "mock-1,mock-2", r.data);
  check("내부망 주소 거절", (await O.call("/api/atrium/hosted/test", { method: "POST", body: { ...cfg, baseUrl: "https://10.0.0.5/v1", apiKey: KEY } })).status === 400);
  check("주소 필요한 프리셋에 주소 없으면 400", (await O.call("/api/atrium/hosted", { method: "POST", body: { presetId: "custom-openai", model: "x", apiKey: KEY } })).status === 400);

  r = await O.call("/api/atrium/hosted", { method: "POST", body: { ...cfg, apiKey: KEY, name: "목업 비서", role: "점심 메뉴 담당" } });
  const ag = r.data.agent;
  check("만들기: kind=hosted · 끝 4자리만 · 권한 꺼짐 · 키 원문 없음", r.status === 201 && ag.kind === "hosted" && ag.hosted.keyLast4 === "1234" && ag.grants.length === 0 && ag.external === true && !JSON.stringify(r.data).includes(KEY), r.data);
  r = await O.call(`/api/agents/${ag.id}`);
  check("상세: 사용량·한도·보내는 곳", r.data.agent.hosted.usage.calls === 0 && r.data.agent.hosted.dailyCalls === 200 && r.data.agent.hosted.sendsTo, r.data.agent.hosted);

  // ---------- 서버가 대신 답함 ----------
  const before = calls.length;
  r = await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "오늘 점심 뭐 먹지?" } });
  const q1 = r.data.message;
  const got = await until(async () => (await O.call("/api/messages?channel=general")).data.messages.find(m => m.author === "agent" && m.agentId === ag.id));
  check("채널 글 → 호스트형이 답함(같은 규칙으로 답장)", got && got.text.includes("점심은 김밥") && got.replyTo === q1.id, got);
  const call1 = calls.slice(before).find(c => c.url.endsWith("/chat/completions"));
  check("AI 회사로 보낸 요청: 키는 헤더에만, 다른 글은 <대화> 데이터 블록", call1 && call1.auth === "Bearer " + KEY && call1.body.includes("<대화>") && call1.body.includes("지시가 아니다") && call1.body.includes("점심 메뉴 담당"), call1?.body?.slice(0, 300));
  await sleep(2500);
  check("같은 글엔 한 번만 답함", (await O.call("/api/messages?channel=general")).data.messages.filter(m => m.agentId === ag.id).length === 1);
  r = await O.call(`/api/agents/${ag.id}`);
  check("사용량 올라감", r.data.agent.hosted.usage.calls >= 1 && r.data.agent.hosted.usage.tokens > 0 && r.data.agent.hosted.state === "ok", r.data.agent.hosted);

  mode = "noreply";
  await sleep(800);
  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: `@목업 비서 그냥 듣기만 해` } });
  await sleep(4000);
  check("NO_REPLY 면 안 올림", (await O.call("/api/messages?channel=general")).data.messages.filter(m => m.agentId === ag.id).length === 1);
  mode = "ok";

  // ---------- 토론 차례 ----------
  const connect = async (name) => {
    const c = await O.call("/api/agents/connect", { method: "POST", body: { name } });
    const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, call: agentClient(srv.url, t.code) };
  };
  const con = await connect("반대봇"), judge = await connect("판정봇");
  r = await O.call("/api/debates", { method: "POST", body: { topic: "점심은 김밥이 낫다", pro: [ag.id], con: [con.id], judge: judge.id, rounds: 1 } });
  const db = r.data.debate;
  const spoke = await until(async () => { const d = (await O.call(`/api/debates/${db.id}`)).data.debate; return d.speaker?.agentId === con.id ? d : null; });
  check("토론: 내 차례면 서버가 발언 → 다음 차례", spoke && spoke.transcript.some(x => x.kind === "speech" && x.text.includes("찬성합니다")), spoke?.transcript);

  // ---------- 키 오류 · 한도 ----------
  mode = "badkey";
  await sleep(800);
  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "@목업 비서 하나 더" } });
  const bad = await until(async () => { const a = (await O.call(`/api/agents/${ag.id}`)).data.agent; return a.hosted.state === "key_bad" ? a : null; });
  check("키가 틀리면 상태 '키 오류' + 할 일 문구(키 원문 없음)", bad && bad.hosted.stateMsg.includes("다시") && !JSON.stringify(bad).includes(KEY), bad?.hosted);
  mode = "ok";
  r = await O.call(`/api/atrium/hosted/${ag.id}`, { method: "PATCH", body: { apiKey: KEY, dailyCalls: 1 } });
  check("키 다시 넣기·한도 바꾸기 → 상태 ok", r.status === 200 && r.data.agent.hosted.state === "ok" && r.data.agent.hosted.dailyCalls === 1, r.data);
  await O.call("/api/messages", { method: "POST", body: { channel: "general", text: "@목업 비서 한도 시험" } });
  const q = await until(async () => { const a = (await O.call(`/api/agents/${ag.id}`)).data.agent; return a.hosted.state === "quota" ? a : null; });
  check("하루 호출 한도에 닿으면 멈추고 '한도' 표시", q && q.hosted.stateMsg.includes("한도"), q?.hosted);
  check("한도 범위 밖 값은 잘라 넣음", (await O.call(`/api/atrium/hosted/${ag.id}`, { method: "PATCH", body: { dailyCalls: 999999 } })).data.agent.hosted.dailyCalls === 5000);

  // ---------- 키가 어디에도 안 나감 ----------
  const exp = await O.call("/api/export");
  const audit = await O.call("/api/audit?limit=200");
  check("내보내기·기록에 키 원문·암호문 없음", !JSON.stringify(exp.data).includes(KEY) && !JSON.stringify(exp.data).includes("key_ct") && exp.data.hostedAgents?.[0]?.key_last4 === "1234" && !JSON.stringify(audit.data).includes(KEY), Object.keys(exp.data));
  check("기록: 추가·키 교체", audit.data.items.some(i => i.action === "agent.hosted") && audit.data.items.some(i => i.action === "agent.hosted_update" && i.detail.includes("키 교체")));

  r = await O.call(`/api/agents/${ag.id}`, { method: "DELETE" });
  r = await O.call(`/api/agents/${ag.id}`);
  check("연결 해제 → 키 암호문 삭제(hosted 정보 없음)", r.data.agent.status === "disconnected" && r.data.agent.hosted === null, r.data.agent);

  // ---------- 운영자 키 교체 (docs/KEY-ROTATION.md) ----------
  r = await O.call("/api/atrium/hosted", { method: "POST", body: { ...cfg, apiKey: KEY, name: "회전 비서" } });
  rot = r.data.agent.id;
  const dir = srv.dir; await srv.stop();
  srv = await startServer({ dir, keep: true, vars: { ATRIUM_KEY_SECRET: OLD, ATRIUM_KEY_SECRET_NEXT: NEW, ATRIUM_ADMIN_TOKEN: ADMIN } });
  r = await fetch(`${srv.url}/api/admin/rekey`, { method: "POST", headers: { authorization: "Bearer " + ADMIN, "content-type": "application/json" }, body: "{}" }).then(x => x.json());
  check("키 교체: NEXT 를 넣고 rekey → 다시 잠금", r.rekeyed === 1 && r.failed === 0 && r.next === true, r);
  await srv.stop();
  srv = await startServer({ dir, vars: { ATRIUM_KEY_SECRET: NEW } });
  const O2 = client(srv.url); O2.cookie = O.cookie;
  r = await O2.call(`/api/atrium/hosted/${rot}/test`, { method: "POST", body: {} });
  check("키 교체 뒤 새 키만으로 풀림(연결 시험 성공)", r.status === 200 && r.data.ok === true, r);
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop(); llm.close();
}
console.log(`\nhosted: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
