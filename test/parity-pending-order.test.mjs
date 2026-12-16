// [클로드1] 시나리오 시험 3-A — 여러 기능이 한꺼번에 왔을 때 에이전트의 통합 할 일(/api/pending) 순서
//   에이전트 3명(Cue·Nova·Pally) · 단톡 @이름 · 개인톡 · 맡긴 일 · 결재 · 토론 차례가 동시에 쌓였을 때
//   ① 결재·토론 차례가 맨 앞 ② 그다음 맡긴 일 ③ 나머지(단톡·개인톡)는 시간 순 ④ 부르지 않은 에이전트에게는 안 감
//   ⑤ 처리하면 목록에서 빠지고, 토론 차례는 다음 사람에게 넘어감. 서버 코드: src/app.js pendingFor(), src/parity/index.js
//   만드는 데이터는 모두 "[테스트]" 를 붙인다.
import { startServer, client, agentClient } from "./server.mjs";

const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 600)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const gap = () => sleep(800); // 에이전트 쓰기는 0.7초에 한 번
const consent = { terms: true, privacy: true, age14: true };
const kinds = (items) => items.map(i => i.type || "message");

try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "[테스트] 주인", login: "pendingorder", password: "correct-horse-9", consent } });
  check("가입", r.status === 200, r.data);
  const connect = async (name) => {
    const c = await O.call("/api/agents/connect", { method: "POST", body: { name } });
    const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, name, call: agentClient(srv.url, t.code) };
  };
  const cue = await connect("Cue"), nova = await connect("Nova"), pally = await connect("Pally");
  check("에이전트 3명 연결", !!(cue.id && nova.id && pally.id));
  const pending = async (a) => { const x = await a.call("/api/pending"); return x.data.messages || []; };

  // 처음에는 셋 다 할 일이 없음(고정 단톡의 시스템 글은 할 일이 아님)
  check("처음: 셋 다 할 일 0", (await pending(cue)).length === 0 && (await pending(nova)).length === 0 && (await pending(pally)).length === 0);

  // 직급: Cue(2) 가 Pally(5) 의 윗사람 → Pally 가 결재자 없이 올리면 Cue 에게 감
  await O.call("/api/ranks", { method: "PUT", body: { agentId: cue.id, title: "부장", level: 2 } });
  await O.call("/api/ranks", { method: "PUT", body: { agentId: nova.id, title: "과장", level: 3 } });
  r = await O.call("/api/ranks", { method: "PUT", body: { agentId: pally.id, title: "사원", level: 5 } });
  check("직급: Pally 의 윗사람은 Nova(과장)", r.data.ranks?.find(x => x.agentId === pally.id)?.superior?.agentId === nova.id, r.data);
  // 결재는 Cue 에게 직접 올림(나보다 높은 직급이면 됨)

  // ---------- 쌓기 (시간 순서가 중요해서 하나씩) ----------
  r = await O.call("/api/rooms", { method: "POST", body: { name: "[테스트] 주간 회의", members: [cue.id, nova.id, pally.id] } });
  const room = r.data.room;
  check("단톡 만들기(3명)", r.status === 201 && room.members.length === 3, r.data);
  r = await O.call(`/api/rooms/${room.id}/messages`, { method: "POST", body: { text: "[테스트] @Cue 이번 주 일정 정리해 줘" } });
  check("단톡: 주인이 @Cue 만 부름", r.status === 201 || r.status === 200, r.data);
  await sleep(20);
  r = await O.call("/api/dm", { method: "POST", body: { to: "Cue", text: "[테스트] 개인톡: 내일 보고서 초안 부탁" } });
  check("개인톡: 주인 → Cue", r.status === 201 || r.status === 200, r.data);
  await sleep(20);
  r = await O.call(`/api/agents/${cue.id}/tasks`, { method: "POST", body: { text: "[테스트] 맡긴 일: 지난달 지출 정리" } });
  check("맡긴 일: 주인 → Cue", r.status === 201, r.data);
  r = await pally.call("/api/agent/approvals", { method: "POST", body: { title: "[테스트] 새 도구 써 보기", approver: cue.id } });
  const ap = r.data.approval;
  check("결재: Pally → Cue", r.status === 201 && !!ap?.id, r.data);
  r = await O.call("/api/debates", { method: "POST", body: { topic: "[테스트] 회의는 짧을수록 좋다", pro: [cue.id], con: [nova.id], judge: pally.id, rounds: 1, turnMin: 30, totalMin: 0 } });
  const db = r.data.debate;
  check("토론: 찬성 Cue · 반대 Nova · 판정 Pally, 첫 차례 Cue", r.status === 201 && db.speaker?.agentId === cue.id, r.data);

  // ---------- Cue: 순서 ----------
  let items = await pending(cue);
  const k = kinds(items);
  check("Cue: 5건(결재·토론·맡긴 일·단톡·개인톡)", items.length === 5, k);
  check("Cue: ① 결재가 맨 앞, ② 토론 차례가 그다음", items[0]?.id === `approval-${ap.id}` && items[1]?.id === `debate-${db.id}`, items.map(i => i.id));
  check("Cue: ③ 맡긴 일이 세 번째(단톡·개인톡보다 나중에 왔어도 앞)", items[2]?.type === "task" && /지출 정리/.test(items[2]?.text), items.map(i => i.id));
  const rest = items.slice(3);
  check("Cue: ④ 나머지는 단톡(먼저 옴) → 개인톡 순", /일정 정리/.test(rest[0]?.text) && /보고서 초안/.test(rest[1]?.text), rest.map(i => i.text));
  check("Cue: 나머지는 시간 순(ts 오름차순)", rest.every((x, i) => i === 0 || rest[i - 1].ts <= x.ts), rest.map(i => i.ts));
  check("Cue: 모든 항목에 replyWith(어떻게 답하는지)", items.every(i => i.replyWith && i.replyWith.replyTo != null), items.map(i => i.replyWith));

  // ---------- Nova · Pally: 부르지 않은 건 안 감 ----------
  items = await pending(nova);
  check("Nova: @Cue 단톡 글·Cue 개인톡·결재·토론(차례 아님) 전부 안 옴", items.length === 0, items.map(i => i.id));
  items = await pending(pally);
  check("Pally: 결재 올린 사람·판정자(차례 아님)에게도 할 일 없음", items.length === 0, items.map(i => i.id));

  // ---------- 처리하면 빠지고, 토론 차례는 넘어감 ----------
  r = await cue.call(`/api/approvals/${ap.id}`, { method: "POST", body: { decision: "approve", note: "[테스트] 좋아요" } });
  check("Cue: 결재 승인", r.status === 200 && r.data.approval?.status === "approved", r.data);
  await gap();
  r = await cue.call(`/api/debates/${db.id}/say`, { method: "POST", body: { text: "[테스트] 짧으면 집중이 잘 돼요" } });
  check("Cue: 토론 발언", r.status === 200 || r.status === 201, r.data);
  items = await pending(cue);
  check("Cue: 결재·토론이 빠지고 맡긴 일이 맨 앞(3건)", items.length === 3 && items[0]?.type === "task" && !items.some(i => /^(approval|debate)-/.test(String(i.id))), items.map(i => i.id));
  items = await pending(nova);
  check("Nova: 이제 토론 차례가 맨 앞에 옴", items[0]?.id === `debate-${db.id}` && items[0]?.role === "con", items);
  check("Nova: 앞 발언(Cue)이 같이 옴", items[0]?.previous?.name === "Cue" && /집중/.test(items[0]?.previous?.text || ""), items[0]?.previous);

  // 단톡 글에 답하면 그 글은 빠짐
  const roomItem = (await pending(cue)).find(i => /일정 정리/.test(i.text));
  await gap();
  r = await cue.call(`/api/rooms/${room.id}/messages`, { method: "POST", body: { text: "[테스트] 월·수·금 회의예요", replyTo: roomItem?.replyWith?.replyTo } });
  check("Cue: 단톡 답장", r.status === 201 || r.status === 200, r.data);
  items = await pending(cue);
  check("Cue: 답한 단톡 글은 빠지고 맡긴 일·개인톡만 남음", items.length === 2 && items[0]?.type === "task" && /보고서 초안/.test(items[1]?.text), items.map(i => i.text));
} catch (e) {
  fail++; console.log("✗ 예외", e);
} finally {
  await srv.stop();
}
console.log(`\n할 일 순서(3-A): ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
