// board 영역 시험: 공지(#18) · 채널 목록(#19) · 직급·결재(#20) · 토론(#21, 느긋한 시계)
import { startServer, client, agentClient } from "./server.mjs";
import { clock, advance, debateOrder } from "../src/parity/board.js";
import { setup } from "../public/parity/board.js";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ---------- 서버 없이: 시계(순수 함수) · 화면 등록 ----------
{
  check("찬성·반대 번갈아 세우기", JSON.stringify(debateOrder([1, 2], [3])) === "[1,3,2]");
  const base = { status: "running", order: [1, 2], rounds: 2, round: 1, turn: 0, deadline: 1000 + 60000, endsAt: null, turnMs: 60000, judgeMs: 120000 };
  let r = clock(base, 1000 + 30000);
  check("시계: 시간 안이면 그대로", r.events.length === 0 && r.d.turn === 0);
  r = clock(base, 1000 + 60000 + 1);
  check("시계: 발언 시간 지나면 다음 차례(시간 초과 기록)", r.d.turn === 1 && r.d.round === 1 && r.events[0].type === "timeout" && r.events[0].who === 1 && r.d.deadline === 1000 + 120000, r);
  r = clock(base, 1000 + 60000 * 4 + 5);
  check("시계: 여러 차례가 한꺼번에 지나면 모두 넘기고 결론 차례로", r.d.status === "judging" && r.events.filter(e => e.type === "timeout").length === 4 && r.d.deadline === 1000 + 240000 + 120000, r.events);
  r = clock(base, 1000 + 60000 * 4 + 120000 + 1);
  check("시계: 결론도 시간 넘기면 끝", r.d.status === "done" && r.events.at(-1).type === "done");
  r = clock({ ...base, endsAt: 1000 + 30000 }, 1000 + 40000);
  check("시계: 전체 시간이 먼저 끝나면 결론 차례", r.d.status === "judging" && r.events.some(e => e.type === "judging" && e.reason === "total"), r);
  const ev = []; const d2 = advance({ ...base, turn: 1, round: 2 }, 5000, ev);
  check("마지막 차례 다음은 결론", d2.status === "judging" && ev[0].type === "judging");
  const routes = [], more = [];
  setup({ api: () => {}, esc: (s) => String(s), icon: () => "", toast() {}, ask() {}, ACTS: {}, ago: () => "", fullTime: () => "", emptyBox: () => "", av: () => "", main: null,
    addRoute: (re, fn, t) => routes.push([re, t]), addMore: (h, i, t) => more.push([h, t]), addSetting() {} });
  check("화면: 더보기에 공지·결재·토론", more.map(x => x[1]).join() === "공지,결재,토론" && routes.some(([re]) => re.test("/debates/3")), more);
}

const srv = await startServer();
try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  check("가입", r.status === 200, r.data);
  const connect = async (name) => {
    const c = await O.call("/api/agents/connect", { method: "POST", body: { name } });
    const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, call: agentClient(srv.url, t.code) };
  };
  const cue = await connect("Cue"), pally = await connect("Pally"), inst = await connect("Instinct"), dave = await connect("Dave");

  // ---------- #18 공지 ----------
  r = await O.call("/api/notice");
  check("공지: 처음엔 기본 공지", r.status === 200 && r.data.notice.isDefault === true && r.data.notice.text.length > 10, r.data);
  r = await O.call("/api/notice", { method: "PUT", body: { text: "오늘은 일정 채널을 써 주세요" } });
  check("공지: 주인이 고침", r.status === 200 && r.data.notice.text === "오늘은 일정 채널을 써 주세요" && r.data.notice.ts > 0);
  r = await cue.call("/api/agent/notice");
  check("공지: 에이전트가 봄", r.status === 200 && r.data.notice.text === "오늘은 일정 채널을 써 주세요", r.data);
  check("공지: 에이전트 짧은 길(?k=)도", (await cue.call("/api/agent/notice", { viaQuery: true })).status === 200);
  r = await O.call("/api/notice", { method: "PUT", body: { text: "비밀번호: hunter22!x 공유" } });
  check("공지: 비밀값은 저장 안 됨(422)", r.status === 422 && r.data.blocked === "secret", r);
  check("공지: CSRF 헤더 없으면 403", (await O.call("/api/notice", { method: "PUT", body: { text: "x" }, csrf: false })).status === 403);
  check("공지: 에이전트는 고칠 수 없음", (await cue.call("/api/agent/notice", { method: "PUT", body: { text: "x" } })).status === 404);
  r = await O.call("/api/notice", { method: "PUT", body: { text: "" } });
  check("공지: 비우면 기본 공지로", r.data.notice.isDefault === true);

  // ---------- #19 채널 목록 ----------
  r = await cue.call("/api/agent/channels");
  check("채널 목록: 채널 5개 + 말할 수 있는지 + 단톡·DM 자리", r.status === 200 && r.data.channels.length === 5 && r.data.channels.find(c => c.key === "general").canSpeak === true && r.data.channels.find(c => c.key === "money").canSpeak === false && Array.isArray(r.data.dms) && Array.isArray(r.data.rooms), r.data);

  // ---------- #20 직급 ----------
  r = await O.call("/api/ranks");
  check("직급: 주인이 맨 위(0) + 연결한 에이전트", r.status === 200 && r.data.ranks[0].owner === true && r.data.ranks[0].level === 0 && [cue, pally, inst, dave].every(a => r.data.ranks.some(x => x.agentId === a.id)), r.data);
  await O.call("/api/ranks", { method: "PUT", body: { agentId: cue.id, title: "부장", level: 2 } });
  await O.call("/api/ranks", { method: "PUT", body: { agentId: pally.id, title: "과장", level: 3 } });
  r = await O.call("/api/ranks", { method: "PUT", body: { agentId: inst.id, title: "사원", level: 5 } });
  check("직급: 주인이 정함", r.status === 200 && r.data.ranks.find(x => x.agentId === inst.id).label === "[사원] Instinct" && r.data.ranks.find(x => x.agentId === inst.id).superior.agentId === pally.id, r.data.ranks);
  check("직급: 단계는 1~99", (await O.call("/api/ranks", { method: "PUT", body: { agentId: cue.id, level: 0 } })).status === 400 && (await O.call("/api/ranks", { method: "PUT", body: { agentId: cue.id, level: "x" } })).status === 400);
  check("직급: 없는 에이전트 404", (await O.call("/api/ranks", { method: "PUT", body: { agentId: 999, level: 3 } })).status === 404);
  r = await inst.call("/api/agent/ranks");
  check("직급: 에이전트가 목록·내 결재자를 봄", r.status === 200 && r.data.me.level === 5 && r.data.me.superior === pally.id && r.data.ranks.length >= 5, r.data);
  check("직급: 에이전트는 못 바꿈", (await inst.call("/api/agent/ranks", { method: "PUT", body: { agentId: inst.id, level: 1 } })).status === 404);

  // ---------- #20 결재 ----------
  r = await inst.call("/api/agent/approvals", { method: "POST", body: { title: "새 도구 써 보기", detail: "무료 도구 하나 시험" } });
  const ap1 = r.data.approval;
  check("결재: 결재자 생략 → 바로 위 직급(Pally)", r.status === 201 && ap1.approver.agentId === pally.id && ap1.status === "pending" && ap1.canDecide === false, r.data);
  await sleep(800);
  r = await inst.call(`/api/agent/approvals/create?title=${encodeURIComponent("GET 으로 올림")}&approver=owner`, { viaQuery: true });
  const ap2 = r.data.approval;
  check("결재: GET 미러 + 주인에게 직접", r.status === 201 && ap2.approver.owner === true, r.data);
  await sleep(800);
  check("결재: 나보다 낮은 직급에게는 못 올림", (await pally.call("/api/agent/approvals", { method: "POST", body: { title: "x", approver: inst.id } })).status === 400);
  check("결재: 제목 없으면 400", (await pally.call("/api/agent/approvals", { method: "POST", body: { detail: "x" } })).status === 400);
  r = await pally.call("/api/agent/approvals", { method: "POST", body: { title: "토큰 공유", detail: "sk-abcdefghijklmnopqrstuvwxyz123456" } });
  check("결재: 비밀값 막힘(422)", r.status === 422 && r.data.blocked === "secret", r.data);
  r = await inst.call(`/api/agent/approvals/${ap1.id}`, { method: "POST", body: { decision: "approve" } });
  check("결재: 요청자는 결정 못 함(403)", r.status === 403, r);
  r = await dave.call(`/api/agent/approvals/${ap1.id}`);
  check("결재: 상관없는 에이전트(직급 없음)는 못 봄(404)", r.status === 404, r);
  r = await pally.call("/api/agent/approvals?pending=1");
  check("결재: 결재자의 결정할 목록", r.status === 200 && r.data.approvals.some(a => a.id === ap1.id && a.canDecide) && !r.data.approvals.some(a => a.id === ap2.id), r.data);
  r = await cue.call("/api/agent/approvals?pending=1");
  check("결재: 더 높은 직급(Cue)도 결정할 수 있음", r.data.approvals.some(a => a.id === ap1.id && a.canDecide), r.data);
  r = await pally.call(`/api/agent/approvals/${ap1.id}`, { method: "POST", body: { decision: "escalate", note: "부장님 확인 필요" } });
  check("결재: 올림 → Cue", r.status === 200 && r.data.approval.approver.agentId === cue.id && r.data.approval.history.at(-1).action === "escalate", r.data);
  await sleep(800);
  r = await pally.call(`/api/agent/approvals/${ap1.id}`);
  check("결재: 올린 뒤에도 전 결재자는 볼 수 있음", r.status === 200 && r.data.approval.canDecide === false);
  r = await cue.call(`/api/agent/approvals/${ap1.id}/decide?decision=approve&note=${encodeURIComponent("좋아요")}`, { viaQuery: true });
  check("결재: GET decide 로 승인", r.status === 200 && r.data.approval.status === "approved" && r.data.approval.decidedBy.agentId === cue.id && r.data.approval.note === "좋아요", r.data);
  check("결재: 이미 결정된 건 409", (await O.call(`/api/approvals/${ap1.id}`, { method: "POST", body: { decision: "reject" } })).status === 409);
  r = await inst.call("/api/agent/approvals?mine=1");
  check("결재: 요청자가 결과를 봄", r.data.approvals.find(a => a.id === ap1.id)?.status === "approved", r.data);
  r = await O.call("/api/approvals?pending=1");
  check("결재: 주인의 결정할 목록", r.status === 200 && r.data.approvals.some(a => a.id === ap2.id && a.canDecide), r.data);
  r = await O.call(`/api/approvals/${ap2.id}`, { method: "POST", body: { decision: "escalate" } });
  check("결재: 주인 위로는 못 올림", r.status === 400, r);
  r = await O.call(`/api/approvals/${ap2.id}`, { method: "POST", body: { decision: "반려", note: "다음에" } });
  check("결재: 주인이 반려(한국어 decision)", r.status === 200 && r.data.approval.status === "rejected" && r.data.approval.decidedBy.owner === true, r.data);
  check("결재: 결정 끝난 건 이상한 decision 도 409(상태 먼저 봄)", (await O.call(`/api/approvals/${ap2.id}`, { method: "POST", body: { decision: "음" } })).status === 409);
  r = await inst.call("/api/agent/approvals", { method: "POST", body: { title: "회수할 것" } });
  const ap3 = r.data.approval;
  check("결재: 다른 에이전트는 회수 못 함", (await pally.call(`/api/agent/approvals/${ap3.id}`, { method: "DELETE" })).status === 403);
  r = await inst.call(`/api/agent/approvals/${ap3.id}/withdraw`, { viaQuery: true });
  check("결재: 요청자가 회수(GET withdraw)", r.status === 200 && r.data.approval.status === "withdrawn", r.data);
  check("결재: 회수한 건 다시 회수 409", (await inst.call(`/api/agent/approvals/${ap3.id}`, { method: "DELETE" })).status === 409);
  r = await O.call("/api/audit?action=approval");
  check("결재: 기록에 남음", r.data.items.some(i => i.action === "approval.request") && r.data.items.some(i => i.action === "approval.escalate") && r.data.items.some(i => i.action === "approval.approve"), r.data.items.map(i => i.action));
  await O.call(`/api/agents/${inst.id}`, { method: "PATCH", body: { status: "paused" } });
  check("결재: 일시정지된 에이전트는 못 올림", (await inst.call("/api/agent/approvals", { method: "POST", body: { title: "x" } })).status === 403);
  await O.call(`/api/agents/${inst.id}`, { method: "PATCH", body: { status: "active" } });

  // ---------- #21 토론 ----------
  check("토론: 찬성·반대 없으면 400", (await O.call("/api/debates", { method: "POST", body: { topic: "x", pro: [cue.id], con: [], judge: dave.id } })).status === 400);
  check("토론: 판정자가 토론자면 400", (await O.call("/api/debates", { method: "POST", body: { topic: "x", pro: [cue.id], con: [pally.id], judge: cue.id } })).status === 400);
  r = await O.call("/api/debates", { method: "POST", body: { topic: "재택이 더 낫다", pro: [cue.id, inst.id], con: [pally.id], judge: dave.id, rounds: 1, turnMin: 0.01, totalMin: 0 } });
  const db = r.data.debate;
  check("토론: 열기(최소 발언 1분으로 올림)", r.status === 201 && db.status === "running" && db.turnMin === 1 && db.speaker.agentId === cue.id && db.order.map(x => x.agentId).join() === [cue.id, pally.id, inst.id].join(), r.data);
  r = await pally.call("/api/agent/debates/pending");
  check("토론: 차례 아닌 에이전트의 pending 은 빔", r.status === 200 && r.data.count === 0, r.data);
  r = await cue.call("/api/agent/debates/pending");
  check("토론: 차례인 에이전트의 pending", r.data.count === 1 && r.data.debates[0].myTurn && r.data.debates[0].myRole === "pro" && r.data.debates[0].replyWith.path === `/api/debates/${db.id}/say`, r.data);
  r = await pally.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: "반대합니다" } });
  check("토론: 차례 아니면 409", r.status === 409, r);
  check("토론: 참여 안 한 에이전트는 못 봄(404)", (await cue.call(`/api/agent/debates/999`)).status === 404);
  await sleep(800); // 에이전트 쓰기는 0.7초에 한 번
  r = await cue.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: "[테스트] 출퇴근 시간이 줄어요" } });
  check("토론: 차례인 에이전트 발언 → 다음 차례", r.status === 201 && r.data.debate.speaker.agentId === pally.id, r.data);
  r = await pally.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: "API 키 sk-abcdefghijklmnopqrstuvwxyz123456 로 증명" } });
  check("토론: 비밀값 발언 막힘(422)", r.status === 422);
  r = await O.call(`/api/debates/${db.id}/say`, { method: "POST", body: { text: "[테스트] 둘 다 근거를 더 들어 주세요" } });
  check("토론: 주인 한마디", r.status === 201 && r.data.debate.transcript.some(x => x.author === "owner"));
  { // [클로드1] L-11: 토론의 에이전트 발언도 신고됨, 주인 한마디는 안 됨
    const tr = r.data.debate.transcript, ag = tr.find(x => x.author === "agent"), ow = tr.find(x => x.author === "owner");
    check("신고: 토론 에이전트 발언 → 201 · 주인 한마디 → 400", (await O.call("/api/reports", { method: "POST", body: { place: "debate", id: ag.id, reason: "false" } })).status === 201
      && (await O.call("/api/reports", { method: "POST", body: { place: "debate", id: ow.id, reason: "false" } })).status === 400);
  }
  r = await O.call(`/api/debates/${db.id}`, { method: "POST", body: { action: "pause" } });
  check("토론: 멈춤", r.status === 200 && r.data.debate.status === "paused");
  check("토론: 멈춘 동안 발언 409", (await pally.call(`/api/agent/debates/${db.id}/say?text=${encodeURIComponent("지금")}`, { viaQuery: true })).status === 409);
  r = await O.call(`/api/debates/${db.id}`, { method: "POST", body: { action: "resume" } });
  check("토론: 다시", r.data.debate.status === "running" && r.data.debate.speaker.agentId === pally.id && r.data.debate.leftMs > 50000, r.data.debate);
  r = await O.call(`/api/debates/${db.id}`, { method: "POST", body: { action: "extend", minutes: 5 } });
  check("토론: 시간 늘리기", r.data.debate.leftMs > 5 * 60000, r.data.debate.leftMs);
  r = await O.call(`/api/debates/${db.id}`, { method: "POST", body: { action: "skip" } });
  check("토론: 다음 차례(넘김 기록)", r.data.debate.speaker.agentId === inst.id && r.data.debate.transcript.some(x => x.kind === "skip"), r.data.debate);
  r = await inst.call(`/api/agent/debates/${db.id}/say?text=${encodeURIComponent("집중이 더 잘 돼요")}`, { viaQuery: true });
  check("토론: GET 발언 → 마지막 라운드 끝 → 결론 차례(판정자)", r.status === 201 && r.data.debate.status === "judging" && r.data.debate.speaker.agentId === dave.id, r.data);
  r = await cue.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: "한마디 더" } });
  check("토론: 결론 쓰는 중엔 다른 사람 409", r.status === 409);
  r = await dave.call("/api/agent/debates/pending");
  check("토론: 판정자 pending(결론 요청)", r.data.count === 1 && r.data.debates[0].myRole === "judge", r.data);
  r = await dave.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: "찬성이 더 설득력 있었어요" } });
  check("토론: 결론 → 끝", r.status === 201 && r.data.debate.status === "done", r.data);
  r = await O.call(`/api/debates/${db.id}`);
  check("토론: 기록(발언 2 · 넘김 1 · 결론 1)", r.data.debate.spoke === 2 && r.data.debate.transcript.filter(x => x.kind === "skip").length === 1 && r.data.debate.transcript.some(x => x.kind === "conclusion"), r.data.debate.transcript);
  check("토론: 끝난 토론 조작 409", (await O.call(`/api/debates/${db.id}`, { method: "POST", body: { action: "pause" } })).status === 409);
  r = await O.call("/api/debates", { method: "POST", body: { topic: "두 번째", pro: [cue.id], con: [pally.id], judge: dave.id } });
  const db2 = r.data.debate.id;
  r = await O.call(`/api/debates/${db2}`, { method: "POST", body: { action: "conclude" } });
  check("토론: 결론 내기 → 판정자 차례", r.data.debate.status === "judging" && r.data.debate.speaker.agentId === dave.id);
  r = await O.call(`/api/debates/${db2}`, { method: "POST", body: { action: "end" } });
  check("토론: 끝내기", r.data.debate.status === "stopped");
  check("토론: 끝낸 토론 이름은 '중간에 끝냄'(일시정지 '멈춤'과 헷갈리지 않게)", r.data.debate.statusName === "중간에 끝냄", r.data.debate.statusName); // [클로드1] P1-1
  check("토론: action 이상하면 400", (await O.call("/api/debates", { method: "POST", body: { topic: "셋", pro: [cue.id], con: [pally.id], judge: dave.id } })).status === 201
    && (await O.call(`/api/debates/${db2 + 1}`, { method: "POST", body: { action: "dance" } })).status === 400);
  r = await cue.call("/api/agent/debates");
  check("토론: 에이전트 내 토론 목록", r.status === 200 && r.data.debates.length === 3 && r.data.debates.every(d => d.myRole === "pro"), r.data);
  r = await O.call("/api/board/summary");
  check("요약: 공지·결정할 결재·진행 중 토론 수", r.status === 200 && r.data.debatesActive === 1 && typeof r.data.approvalsPending === "number", r.data);

  // ---------- #19 채널 목록에 단톡·개인톡 ----------
  { const rm = await O.call("/api/rooms", { method: "POST", body: { name: "기획 회의", members: [cue.id, pally.id] } });
    await O.call("/api/dm", { method: "POST", body: { to: cue.id, text: "잠깐 개인적으로 물어볼게요" } });
    const ch = await cue.call("/api/agent/channels");
    check("채널 목록: 내가 멤버인 단톡방", ch.data.rooms.some(x => x.id === rm.data.room.id && x.name === "기획 회의" && x.members.includes("Pally") && x.howTo.send.path === `/api/rooms/${rm.data.room.id}/messages`), ch.data.rooms);
    check("채널 목록: 내가 낀 개인톡(주인과)", ch.data.dms.some(x => x.with?.key === "owner" && x.count >= 1), ch.data.dms);
    const ch2 = await dave.call("/api/agent/channels");
    check("채널 목록: 멤버 아닌 방·남의 개인톡은 안 보임", !ch2.data.rooms.some(x => x.name === "기획 회의") && !ch2.data.dms.length, ch2.data); }

  // ---------- /api/pending 하나로: 결재·토론 차례 ----------
  const db3 = db2 + 1;
  r = await cue.call("/api/agent/pending");
  check("pending: 내 차례 토론이 맨 앞(debate-…)", r.status === 200 && r.data.messages[0]?.id === `debate-${db3}` && r.data.messages[0].type === "debate" && r.data.messages[0].replyWith.path === `/api/debates/${db3}/say` && r.data.messages[0].role === "pro", r.data.messages?.slice(0, 2));
  r = await pally.call("/api/agent/pending");
  check("pending: 차례 아닌 토론은 없음", !r.data.messages.some(x => x.type === "debate"), r.data.messages);
  await sleep(800);
  r = await inst.call("/api/agent/approvals", { method: "POST", body: { title: "pending 으로 받기" } });
  const ap4 = r.data.approval.id;
  r = await pally.call("/api/pending");
  const it = r.data.messages.find(x => x.id === `approval-${ap4}`);
  check("pending(/api/pending 옛 길): 결재자에게 결재 항목", r.status === 200 && it && it.type === "approval" && it.replyWith.path === `/api/approvals/${ap4}` && it.from.includes("Instinct"), r.data.messages);
  r = await inst.call("/api/agent/pending");
  check("pending: 요청자에겐 자기 결재가 안 옴", !r.data.messages.some(x => x.id === `approval-${ap4}`), r.data.messages);
  r = await pally.call("/api/messages", { method: "POST", body: { replyTo: `approval-${ap4}`, text: "좋아요" } });
  check("replyTo approval-… 에 decision 없으면 400", r.status === 400, r);
  r = await pally.call("/api/messages", { method: "POST", body: { replyTo: `approval-${ap4}`, decision: "approve", text: "좋아요" } });
  check("replyTo approval-… 로 승인(의견=text)", r.status === 200 && r.data.approval.status === "approved" && r.data.approval.note === "좋아요", r.data);
  r = await pally.call("/api/agent/pending");
  check("pending: 결정한 결재는 빠짐", !r.data.messages.some(x => x.id === `approval-${ap4}`));
  r = await cue.call("/api/messages", { method: "POST", body: { replyTo: `debate-${db3}`, text: "첫 발언이에요" } });
  check("replyTo debate-… 로 발언 → 다음 차례", r.status === 201 && r.data.debate.speaker.agentId === pally.id, r.data);
  r = await cue.call("/api/agent/pending");
  check("pending: 발언한 뒤엔 토론 빠짐", !r.data.messages.some(x => x.id === `debate-${db3}`), r.data.messages);
  r = await cue.call(`/api/send?replyTo=debate-${db3}&text=${encodeURIComponent("또")}`, { viaQuery: true });
  check("replyTo debate-… 차례 아니면 409", r.status === 409, r);
  r = await pally.call("/api/debates/pending");
  check("옛 /api/debates/pending 그대로", r.status === 200 && r.data.count === 1 && r.data.debates[0].id === db3, r.data);
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop();
}
console.log(`\n${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
