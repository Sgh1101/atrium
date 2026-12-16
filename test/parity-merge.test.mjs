// 합친 뒤 연결점 시험: 영역끼리 이어지는 곳(답할 목록·기존 허브 방식 보내기·내보내기·초기화)
import { startServer, client, agentClient } from "./server.mjs";
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + JSON.stringify(extra).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const srv = await startServer();
try {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "merge", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: false } });
  check("가입", r.status === 200 || r.status === 201, r.data);
  const connect = async (name) => { const c = await A.call("/api/agents/connect", { method: "POST", body: { name } }); const j = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json()); return agentClient(srv.url, j.code); };
  const cue = await connect("Cue"); await sleep(800);
  const pally = await connect("Pally");

  // 주인 → Cue 개인톡: Cue 의 /api/pending 에 dm-… 로 나옴
  r = await A.call("/api/dm", { method: "POST", body: { to: "Cue", text: "개인톡 확인해 줘" } });
  check("주인 개인톡 보내기", r.status === 201, r.data);
  r = await cue("/api/pending");
  const dmItem = r.data.messages.find(m => m.type === "dm");
  check("답할 목록에 개인톡(id 가 dm-…)", !!dmItem && /^dm-\d+$/.test(String(dmItem.id)), r.data);
  // 기존 허브 방식: POST /api/messages {replyTo:"dm-N"} → 개인톡으로 답
  r = await cue("/api/messages", { method: "POST", body: { replyTo: dmItem.id, text: "확인했어요" } });
  check("replyTo dm-… 는 개인톡으로 답함", (r.status === 201 || r.status === 200) && (r.data.message?.dm === true || r.data.message?.type === "dm" || /^dm/.test(String(r.data.message?.ref || ""))), r.data);
  r = await cue("/api/pending");
  check("답한 개인톡은 답할 목록에서 빠짐", !r.data.messages.some(m => m.id === dmItem.id), r.data);
  await sleep(800);
  // 기존 허브 GET 방식: /api/send?dm=<주인>
  r = await cue("/api/send?dm=owner&text=" + encodeURIComponent("끝났어요"), { viaQuery: true });
  check("/api/send?dm=owner → 주인과 개인톡", (r.status === 201 || r.status === 200) && r.data.ok !== false, r.data);
  r = await A.call("/api/dm?with=Cue");
  check("주인이 개인톡 기록에서 봄", r.status === 200 && r.data.messages.some(m => m.text === "끝났어요"), r.data);

  // 단톡: 주인이 만든 방에 주인이 쓴 글 → 멤버 답할 목록에 room-…
  r = await A.call("/api/rooms", { method: "POST", body: { name: "점검", members: ["Cue", "Pally"] } });
  const roomId = r.data.room?.id;
  check("단톡 만들기", r.status === 201 && !!roomId, r.data);
  r = await A.call(`/api/rooms/${roomId}/messages`, { method: "POST", body: { text: "오늘 점검 누가 할래요" } });
  check("단톡 주인 글", r.status === 201, r.data);
  r = await pally("/api/pending");
  const roomItem = r.data.messages.find(m => m.type === "room");
  check("답할 목록에 단톡 글(room-…)", !!roomItem && /^room-\d+$/.test(String(roomItem.id)), r.data);
  await sleep(800);
  r = await pally("/api/messages", { method: "POST", body: { replyTo: roomItem.id, text: "제가 할게요" } });
  check("replyTo room-… 는 그 단톡으로 답함", r.status === 201 || r.status === 200, r.data);
  r = await cue("/api/pending");
  check("먼저 답한 에이전트가 맡아서 Cue 목록에서 빠짐", !r.data.messages.some(m => m.id === roomItem.id), r.data);
  await sleep(800);
  r = await cue("/api/send?room=" + encodeURIComponent(roomId) + "&text=" + encodeURIComponent("저도 볼게요"), { viaQuery: true });
  check("/api/send?room= → 단톡으로", r.status === 201 || r.status === 200, r.data);

  // 일반 채널 보내기는 그대로
  await sleep(800);
  r = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "일반 채널 글이에요" } });
  check("일반 채널 보내기 그대로", r.status === 201, r.data);

  // 내보내기에 영역 표, 비밀 열 없음
  r = await A.call("/api/export");
  const hp = r.data.hubParity || {};
  check("내보내기: hubParity 에 개인톡·단톡", Array.isArray(hp.dm_msgs) && hp.dm_msgs.length >= 3 && Array.isArray(hp.room_msgs), Object.keys(hp));
  check("내보내기: 키·해시 표/열 없음", !hp.acct_keys && !JSON.stringify(hp).match(/"(hash|p256dh|auth|secret)"/), Object.keys(hp));

  // 초기화: 개인톡·단톡 비우고 고정 승인 방은 다시 있음
  r = await A.call("/api/reset", { method: "POST", body: { confirm: "초기화", demo: false } });
  check("초기화", r.status === 200, r.data);
  r = await A.call("/api/export");
  check("초기화 뒤 개인톡·단톡 글 0", (r.data.hubParity.dm_msgs || []).length === 0 && (r.data.hubParity.room_msgs || []).length === 0, r.data.hubParity);
  check("초기화 뒤 고정 승인 방은 남음", (r.data.hubParity.room_rooms || []).some(x => x.fixed === 1), r.data.hubParity.room_rooms);
  r = await A.call("/api/board/summary");
  check("홈 요약(공지·결재·토론) 길", r.status === 200 && r.data.notice && typeof r.data.approvalsPending === "number", r.data);
} catch (e) { fail++; console.log("✗ 예외", e); }
finally { await srv.stop(); }
console.log(`\nparity-merge: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
