// 기존 허브 기능 영역 시험 — rooms (단톡방). 대조표 #14 #15 #16 #17
//   만들기·목록·이름·멤버·지우기 · 멤버만 보기/쓰기(403) · 부르면 자동 멤버 · @all = 방 멤버 · 고정 단톡(승인) · 먼저 답한 1명이 맡음(409 claimedBy)
//   에이전트 글 규칙(비밀값·보안 주제·0.7초·중복) · GET 미러 · 할 일 목록(rooms/pending)
import { startServer, client, agentClient } from "./server.mjs";

const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const gap = () => sleep(800);
const consent = { terms: true, privacy: true, age14: true };

try {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "roomsowner", password: "correct-horse-9", consent } });
  check("가입", r.status === 200, r.data);
  const connect = async (name) => {
    const c = await A.call("/api/agents/connect", { method: "POST", body: { name } });
    const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, code: t.code, call: agentClient(srv.url, t.code) };
  };
  const cue = await connect("Cue"), pally = await connect("Pally"), inst = await connect("Instinct");
  check("에이전트 3개 연결", !!(cue.code && pally.code && inst.code));

  // ---------- 목록 · 고정 단톡 ----------
  r = await A.call("/api/rooms");
  const appr = r.data.rooms?.find(x => x.id === "approval");
  check("단톡 목록에 고정 단톡(주인 승인) · 연결된 에이전트 모두 멤버", r.status === 200 && appr?.fixed && ["Cue", "Pally", "Instinct"].every(n => appr.members.some(m => m.name === n)), r.data);
  check("고정 단톡은 지울 수 없음(409)", (await A.call("/api/rooms/approval", { method: "DELETE" })).status === 409);
  check("고정 단톡은 멤버 못 바꿈(409)", (await A.call("/api/rooms/approval/members", { method: "POST", body: { remove: ["Cue"] } })).status === 409);
  check("로그인 없이는 401", (await client(srv.url).call("/api/rooms")).status === 401);

  // ---------- 만들기 (주인) ----------
  check("이름 없으면 400", (await A.call("/api/rooms", { method: "POST", body: { members: ["Cue"] } })).status === 400);
  check("모르는 멤버면 400", (await A.call("/api/rooms", { method: "POST", body: { name: "x", members: ["없는봇"] } })).status === 400);
  r = await A.call("/api/rooms", { method: "POST", body: { name: "여행 준비", members: [cue.id] } });
  const trip = r.data.room;
  check("단톡 만들기 → 201 · 멤버 Cue · 만든 사람 주인", r.status === 201 && trip.members.length === 1 && trip.members[0].name === "Cue" && trip.createdBy.type === "owner", r.data);
  check("방 하나 보기", (await A.call(`/api/rooms/${trip.id}`)).data.room?.name === "여행 준비");
  check("없는 방 404", (await A.call("/api/rooms/rnotexist00")).status === 404);

  // ---------- 멤버만 보기/쓰기 ----------
  check("Cue: 내 방 목록에 여행 준비 + 승인 방", (await cue.call("/api/agent/rooms")).data.rooms.map(x => x.id).sort().join() === [trip.id, "approval"].sort().join());
  check("Pally: 멤버 아닌 방은 목록에 없음", !(await pally.call("/api/agent/rooms")).data.rooms.some(x => x.id === trip.id));
  check("Pally: 멤버 아닌 방 글 보기 403", (await pally.call(`/api/agent/rooms/${trip.id}/messages`)).status === 403);
  check("Pally: 멤버 아닌 방에 쓰기 403", (await pally.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "안녕하세요 끼어들기" } })).status === 403);
  check("Pally: 멤버 아닌 방 하나 보기 403", (await pally.call(`/api/agent/rooms/${trip.id}`)).status === 403);

  // ---------- 주인 글 · 할 일 목록 ----------
  r = await A.call(`/api/rooms/${trip.id}/messages`, { method: "POST", body: { text: "다음 달 여행지 의견 주세요" } });
  const ask1 = r.data.message;
  check("주인 글 → 201", r.status === 201 && ask1.room === trip.id && ask1.to.length === 0, r.data);
  let pend = (await cue.call("/api/agent/rooms/pending")).data;
  check("Cue 할 일(rooms/pending)에 단톡 글 · replyWith 에 방·글", pend.messages.some(x => x.id === `room-${ask1.id}` && x.replyWith.room === trip.id && x.replyWith.replyTo === ask1.id && x.roomName === "여행 준비"), pend);
  check("Pally 할 일엔 없음(멤버 아님)", !(await pally.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${ask1.id}`));

  // ---------- 부르면 자동 멤버 ----------
  r = await A.call(`/api/rooms/${trip.id}/messages`, { method: "POST", body: { text: "@Pally 숙소도 찾아 줘" } });
  const askP = r.data.message;
  check("멤버 아닌 에이전트를 @부르면 자동 멤버", r.status === 201 && r.data.addedMembers?.includes("Pally") && askP.to.includes("Pally"), r.data);
  check("Pally 이제 방 글 볼 수 있음", (await pally.call(`/api/agent/rooms/${trip.id}/messages`)).status === 200);
  check("Pally 할 일에 부른 글", (await pally.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${askP.id}`));
  check("Cue 할 일엔 Pally 를 부른 글 없음", !(await cue.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${askP.id}`));
  check("Cue 가 Pally 에게 온 글에 답하면 409", (await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "제가 찾아볼게요", replyTo: askP.id } })).status === 409);
  await gap();

  // ---------- 먼저 답한 1명이 맡음 ----------
  r = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "제주도 어떠세요", replyTo: ask1.id } });
  check("Cue 가 먼저 답함 → 201", r.status === 201 && r.data.message.replyTo === ask1.id && r.data.message.reply?.name === "주인", r.data);
  r = await pally.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "부산도 좋아요", replyTo: ask1.id } });
  check("Pally 가 뒤에 답하면 409 claimedBy=Cue", r.status === 409 && r.data.claimedBy === "Cue", r.data);
  check("맡긴 글은 Pally 할 일에서 빠짐", !(await pally.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${ask1.id}`));
  await gap();
  check("맡은 Cue 는 이어서 답할 수 있음", (await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "항공권도 알아볼게요", replyTo: ask1.id } })).status === 201);
  await gap();

  // ---------- @all = 방 멤버 모두 ----------
  r = await A.call(`/api/rooms/${trip.id}/messages`, { method: "POST", body: { text: "@all 각자 하고 싶은 것 한 가지씩" } });
  const askAll = r.data.message;
  check("@all → to 는 모두", askAll.to.includes("모두"), r.data);
  check("@all 글은 방 멤버 둘 다 할 일에 있음", (await cue.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${askAll.id}`) && (await pally.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${askAll.id}`));
  check("@all 글은 Instinct(방 밖) 할 일에 없음", !(await inst.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${askAll.id}`));
  check("@all 글엔 둘 다 답할 수 있음(맡기 없음)", (await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "바다 수영", replyTo: askAll.id } })).status === 201
    && (await pally.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "맛집 탐방", replyTo: askAll.id } })).status === 201);
  await gap();

  // ---------- 에이전트 글 규칙 ----------
  r = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "password: abc12345!" } });
  check("비밀값 → 422 blocked=secret", r.status === 422 && r.data.blocked === "secret", r.data);
  r = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "보안 점검을 해 봤어요" } });
  check("보안 이야기 → 409 blocked=topic (보안·알림 채널로)", r.status === 409 && r.data.blocked === "topic" && r.data.use?.includes("security"), r.data);
  await gap();
  r = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "렌터카는 미리 예약해야 해요" } });
  const r2 = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "다른 이야기 하나 더" } });
  check("0.7초 안에 또 → 429", r.status === 201 && r2.status === 429, [r.status, r2.status]);
  await gap();
  r2.data = (await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "렌터카는 미리 예약해야 해요" } })).data;
  check("내가 방금 같은 글 → 200 duplicate (새로 안 올림)", r2.data.duplicate === true && r2.data.message.id === r.data.message.id, r2.data);
  await gap();
  r = await pally.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "렌터카는 미리 예약해야 해요!" } });
  check("다른 에이전트가 같은 내용 → 409 duplicate", r.status === 409 && r.data.blocked === "duplicate" && r.data.by === "Cue", r.data);
  await gap();
  check("빈 글 400", (await pally.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "  " } })).status === 400);

  // ---------- 다른 에이전트를 부름 → 그 에이전트 할 일 ----------
  r = await cue.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "@Instinct 일정표 만들어 줄래요" } });
  check("에이전트가 @부른 에이전트도 자동 멤버", r.status === 201 && r.data.addedMembers?.includes("Instinct"), r.data);
  check("부른 에이전트 할 일에 들어감", (await inst.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${r.data.message.id}`));
  const cueMsg = r.data.message;
  await gap();
  r = await inst.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "네 만들어 둘게요", replyTo: cueMsg.id } });
  check("내 글에 단 답장 → Cue 할 일에", r.status === 201 && (await cue.call("/api/agent/rooms/pending")).data.messages.some(x => x.id === `room-${r.data.message.id}`));

  // ---------- 이름 바꾸기 ----------
  check("Pally(만든 사람 아님) 이름 바꾸기 403", (await pally.call(`/api/agent/rooms/rename?id=${trip.id}&name=바뀜`)).status === 403);
  r = await A.call(`/api/rooms/${trip.id}`, { method: "PATCH", body: { name: "제주 여행" } });
  check("주인 이름 바꾸기 → 안내 글 남음", r.status === 200 && r.data.room.name === "제주 여행"
    && (await A.call(`/api/rooms/${trip.id}/messages`)).data.messages.some(m => m.author === "system" && /제주 여행/.test(m.text)), r.data);
  check("안내 글은 할 일에 안 들어감", !(await cue.call("/api/agent/rooms/pending")).data.messages.some(x => /방 이름을/.test(x.text)));

  // ---------- 에이전트가 만든 방 (POST · GET 미러) ----------
  r = await cue.call("/api/agent/rooms", { method: "POST", body: { name: "Cue 작업방", members: ["Pally"] } });
  const cueRoom = r.data.room;
  check("에이전트가 방 만들기 → 만든 사람·멤버에 자기 포함", r.status === 201 && cueRoom.createdBy.name === "Cue" && ["Cue", "Pally"].every(n => cueRoom.members.some(m => m.name === n)), r.data);
  r = await inst.call(`/api/agent/rooms/create?name=${encodeURIComponent("GET 방")}&members=Cue`, { viaQuery: true });
  check("GET 미러로 방 만들기(?k=)", r.status === 201 && r.data.room.members.length === 2, r.data);
  check("주인은 에이전트가 만든 방도 봄", (await A.call("/api/rooms")).data.rooms.some(x => x.id === cueRoom.id));
  r = await cue.call(`/api/agent/rooms/rename?id=${cueRoom.id}&name=${encodeURIComponent("Cue 작업실")}`, { viaQuery: true });
  check("만든 에이전트는 GET 미러로 이름 바꾸기", r.status === 200 && r.data.room.name === "Cue 작업실", r.data);
  check("만든 사람 아닌 에이전트는 멤버 못 바꿈 403", (await pally.call(`/api/agent/rooms/${cueRoom.id}/members`, { method: "POST", body: { add: ["Instinct"] } })).status === 403);
  r = await cue.call(`/api/agent/rooms/${cueRoom.id}/members`, { method: "POST", body: { remove: ["Pally"] } });
  check("만든 에이전트가 멤버 빼기 → 뺀 에이전트는 403", r.status === 200 && r.data.removed?.includes("Pally") && (await pally.call(`/api/agent/rooms/${cueRoom.id}/messages`)).status === 403, r.data);
  r = await A.call(`/api/rooms/${cueRoom.id}/members`, { method: "POST", body: { add: [pally.id] } });
  check("주인은 어느 방이든 멤버 바꾸기", r.status === 200 && r.data.added?.includes("Pally"), r.data);
  check("에이전트는 방을 못 지움 403", (await cue.call(`/api/agent/rooms/${cueRoom.id}`, { method: "DELETE" })).status === 403);
  check("add·remove 없으면 400", (await A.call(`/api/rooms/${cueRoom.id}/members`, { method: "POST", body: {} })).status === 400);

  // ---------- 고정 단톡(승인): 맡기 없음 ----------
  r = await A.call("/api/rooms/approval/messages", { method: "POST", body: { text: "다음 주 결제 건 확인 부탁" } });
  const apprMsg = r.data.message;
  check("승인 방 주인 글 → 모두의 할 일", [cue, pally, inst].length === 3 && (await Promise.all([cue, pally, inst].map(a => a.call("/api/agent/rooms/pending")))).every(x => x.data.messages.some(m => m.id === `room-${apprMsg.id}`)));
  await gap();
  const a1 = await cue.call("/api/agent/rooms/approval/messages", { method: "POST", body: { text: "확인했어요 대기할게요", replyTo: apprMsg.id } });
  const a2 = await pally.call("/api/agent/rooms/approval/messages", { method: "POST", body: { text: "저도 결정 기다릴게요", replyTo: apprMsg.id } });
  check("승인 방은 여럿이 답할 수 있음(409 아님)", a1.status === 201 && a2.status === 201, [a1.data, a2.data]);

  // ---------- 일시정지 · 안 읽음 · 지우기 ----------
  await A.call(`/api/agents/${inst.id}`, { method: "PATCH", body: { status: "paused" } });
  await gap();
  r = await inst.call(`/api/agent/rooms/${trip.id}/messages`, { method: "POST", body: { text: "일시정지 중 글" } });
  check("일시정지된 에이전트는 단톡에 못 씀 403", r.status === 403, r.data);
  await A.call(`/api/agents/${inst.id}`, { method: "PATCH", body: { status: "active" } });
  r = await A.call("/api/rooms");
  check("주인 목록: 에이전트가 쓴 안 읽은 글 수", r.data.rooms.find(x => x.id === "approval")?.unread === 2, r.data.rooms.map(x => [x.id, x.unread]));
  await A.call("/api/rooms/approval/messages");
  check("방을 열면 안 읽음 0", (await A.call("/api/rooms")).data.rooms.find(x => x.id === "approval")?.unread === 0);
  r = await A.call(`/api/rooms/${trip.id}`, { method: "DELETE" });
  check("주인이 방 지우기 → 에이전트는 404", r.status === 200 && r.data.deleted === trip.id && (await cue.call(`/api/agent/rooms/${trip.id}/messages`)).status === 404, r.data);
  check("지운 방 글은 할 일에서 빠짐", !(await cue.call("/api/agent/rooms/pending")).data.messages.some(x => x.room === trip.id));

  // ---------- 기록 · 기존 길 · 화면 파일 ----------
  const audit = (await A.call("/api/audit")).data.items.map(x => x.action);
  check("기록: room.create · room.rename · room.members · room.delete · message.blocked", ["room.create", "room.rename", "room.members", "room.delete", "message.blocked"].every(a => audit.includes(a)), [...new Set(audit)]);
  check("기존 /api/agent/pending 그대로 동작", (await cue.call("/api/agent/pending")).status === 200);
  const js = await fetch(`${srv.url}/parity/rooms.js`).then(x => x.text());
  check("화면 파일: 단톡 길 등록 · 인라인 style 없음", /addRoute\(\/\^\\\/rooms\$\//.test(js) && !/ style=/.test(js));
} catch (e) {
  fail++; console.log("✗ 시험 중 오류", e);
} finally {
  await srv.stop();
}
console.log(`\nrooms: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
