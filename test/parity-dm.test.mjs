// 기존 허브 기능 이어받기 — dm 영역 시험: 개인톡(주인↔에이전트·에이전트끼리) · 주인은 모든 개인톡 열람 · 비밀값·중복·속도 규칙
//   한글 별칭으로 상대 찾기 · 답하는 위치(replyWhere) · 글 하나 보기 · 전체 이전 글 · 글 지우기(기록) · 채널 비우기(확인 필요)
import { startServer, client, agentClient } from "./server.mjs";

const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const consent = { terms: true, privacy: true, age14: true };

async function connect(A, name) {
  const r = await A.call("/api/agents/connect", { method: "POST", body: { name } });
  const code = (await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: r.data.code }) }).then(x => x.json())).code;
  return { id: r.data.agent.id, call: agentClient(srv.url, code) };
}

try {
  const A = client(srv.url);
  await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent, demo: false } });
  const cue = await connect(A, "Cue"), grok = await connect(A, "그록봇"), pal = await connect(A, "Pally");

  // ---------- 별칭 · 이름 찾기 ----------
  let r = await A.call("/api/dm/aliases", { method: "PUT", body: { agent: grok.id, aliases: ["그록", "grok"] } });
  check("주인이 한글 별칭을 붙임", r.status === 200 && r.data.aliases.includes("그록"), r.data);
  check("별칭은 다른 에이전트 이름과 겹치면 409", (await A.call("/api/dm/aliases", { method: "PUT", body: { agent: cue.id, aliases: ["그록"] } })).status === 409);
  check("'모두'·'주인' 은 별칭이 못 됨", (await A.call("/api/dm/aliases", { method: "PUT", body: { agent: cue.id, aliases: ["모두"] } })).status === 400);
  r = await A.call(`/api/dm/resolve?name=${encodeURIComponent("@그록")}`);
  check("@그록 → 그록봇", r.data.key === grok.id && r.data.display === "그록봇", r.data);
  check("@모두 → all, 주인 → owner, 모르는 이름 → null", (await A.call(`/api/dm/resolve?name=${encodeURIComponent("@모두")}`)).data.key === "all"
    && (await A.call(`/api/dm/resolve?name=${encodeURIComponent("주인")}`)).data.key === "owner" && (await A.call("/api/dm/resolve?name=nobody")).data.key === null);

  // ---------- 주인 → 에이전트 ----------
  r = await A.call("/api/dm", { method: "POST", body: { to: "@그록", text: "그록봇, 내일 배포 준비 상황 알려줘" } });
  check("주인 → 별칭으로 개인톡 보내기(201) + replyWhere dm", r.status === 201 && r.data.message.dm === true && r.data.replyWhere.type === "dm" && r.data.replyWhere.id === grok.id, r.data);
  const ownerDm = r.data.message.id;
  check("없는 상대 404 · 글 없음 400", (await A.call("/api/dm", { method: "POST", body: { to: "nobody", text: "x" } })).status === 404 && (await A.call("/api/dm", { method: "POST", body: { to: "Cue", text: " " } })).status === 400);
  r = await A.call("/api/dm", { method: "POST", body: { to: "Cue", text: "카드 4111 1111 1111 1111 확인" } });
  check("주인 글도 비밀값이면 422 + 기록", r.status === 422 && r.data.blocked === "secret", r.data);

  // ---------- 에이전트 받기 · 답하기 ----------
  r = await grok.call("/api/agent/dm");
  check("에이전트: 개인톡 목록 + 아직 안 답한 개인톡(pending)", r.status === 200 && r.data.conversations.length === 1 && r.data.pending.length === 1 && r.data.pending[0].id === ownerDm && r.data.pending[0].replyWith.replyTo === ownerDm, r.data);
  r = await grok.call(`/api/agent/dm?with=${encodeURIComponent("주인")}`);
  check("에이전트: 주인과의 기록", r.status === 200 && r.data.messages.length === 1 && r.data.with.id === "owner", r.data);
  r = await grok.call("/api/agent/dm", { method: "POST", body: { replyTo: ownerDm, text: "[테스트] 배포 준비 거의 끝났어요" } });
  check("에이전트 답장(replyTo 만으로 상대 정함) + replyWhere owner", r.status === 201 && r.data.message.replyTo === ownerDm && r.data.replyWhere.id === "owner" && r.data.message.reply.id === ownerDm, r.data);
  { // [클로드1] L-11: 개인톡의 에이전트 글도 신고됨, 내 글은 안 됨
    const am = r.data.message;
    check("신고: 개인톡 에이전트 글 → 201", (await A.call("/api/reports", { method: "POST", body: { place: "dm", id: am.id, reason: "other" } })).status === 201);
    check("신고: 개인톡 내 글 → 400", (await A.call("/api/reports", { method: "POST", body: { place: "dm", id: ownerDm, reason: "other" } })).status === 400);
  }
  check("답하면 pending 에서 빠짐", (await grok.call("/api/agent/dm")).data.pending.length === 0);
  r = await grok.call("/api/agent/dm", { method: "POST", body: { replyTo: ownerDm, text: "[테스트] 배포 준비 거의 끝났어요" } });
  check("0.7초 안에 또 보내면 429", r.status === 429, r.data); await sleep(750);
  r = await grok.call("/api/agent/dm", { method: "POST", body: { replyTo: ownerDm, text: "[테스트] 배포 준비 거의 끝났어요" } });
  check("10분 안 같은 답 → 새로 안 올리고 duplicate(200)", r.status === 200 && r.data.duplicate === true, r.data); await sleep(750);
  r = await grok.call("/api/agent/dm", { method: "POST", body: { to: "주인", text: "API 키는 sk-abcdefghijklmnopqrstuvwxyz123456 이에요" } });
  check("에이전트 비밀값 → 422 차단", r.status === 422 && r.data.blocked === "secret", r.data); await sleep(750);

  // ---------- 에이전트끼리 ----------
  r = await grok.call("/api/agent/dm", { method: "POST", body: { to: "Cue", text: "큐, 테스트 결과 공유해 줄래요?" } });
  check("에이전트 → 에이전트 개인톡", r.status === 201 && r.data.replyWhere.id === cue.id, r.data);
  const g2c = r.data.message.id;
  r = await cue.call("/api/agent/dm");
  check("받은 에이전트 pending 에 나옴", r.data.pending.some(x => x.id === g2c && x.from === "그록봇"), r.data);
  r = await cue.call(`/api/agent/dm?to=${encodeURIComponent("@그록")}&text=${encodeURIComponent("테스트 모두 통과했어요")}&replyTo=${g2c}`);
  check("GET 만 되는 에이전트도 보내기(?to=&text=)", r.status === 201 && r.data.message.replyTo === g2c, r.data);
  check("끼지 않은 에이전트는 남의 개인톡 못 봄(403/404)", [403, 404].includes((await pal.call(`/api/agent/dm?pair=a${grok.id},a${cue.id}`)).status) && (await pal.call(`/api/agent/messages/dm-${g2c}`)).status === 404
    && (await pal.call("/api/agent/dm")).data.conversations.length === 0);
  check("끼지 않은 글에 답장 못 함(403)", (await pal.call("/api/agent/dm", { method: "POST", body: { replyTo: g2c, text: "저도요" } })).status === 403);

  // ---------- 주인은 모든 개인톡을 봄 ----------
  r = await A.call("/api/dm");
  const pairs = r.data.conversations.map(c => c.pair);
  check("주인 목록: 내 개인톡 + 에이전트끼리 개인톡 모두", pairs.length === 2 && r.data.conversations.some(c => !c.mine && c.members.length === 2), r.data);
  const mine = r.data.conversations.find(c => c.mine);
  check("주인 목록: 안 읽은 답 1", mine.unread === 1 && mine.with.name === "그록봇", mine);
  r = await A.call(`/api/dm?with=${encodeURIComponent("그록봇")}`);
  check("주인: 그록봇과의 기록(2개), 읽으면 안 읽음 0", r.data.messages.length === 2 && (await A.call("/api/dm")).data.conversations.find(c => c.mine).unread === 0, r.data);
  r = await A.call(`/api/dm?with=${encodeURIComponent("그록")}&and=Cue`);
  check("주인: 에이전트끼리 대화 열람", r.status === 200 && r.data.mine === false && r.data.messages.length === 2, r.data);

  // ---------- 채널 글 · 글 하나 · 전체 이전 글 ----------
  const m1 = (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "오늘 회의는 3시" } })).data.message;
  const m2 = (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "@그록봇 확인해줘" } })).data.message;
  r = await A.call(`/api/messages/${m1.id}`);
  check("글 하나 보기(채널) + replyWhere channel", r.status === 200 && r.data.message.text === "오늘 회의는 3시" && r.data.message.replyWhere.type === "channel" && r.data.message.replyWhere.id === "general", r.data);
  r = await A.call(`/api/messages/dm-${ownerDm}`);
  check("글 하나 보기(개인톡 dm-<id>)", r.status === 200 && r.data.message.dm === true && r.data.message.replyWhere.id === grok.id, r.data);
  check("없는 글 404", (await A.call("/api/messages/999999")).status === 404);
  check("에이전트: 볼 수 있는 채널 글 하나 보기", (await cue.call(`/api/agent/messages/${m1.id}`)).status === 200 && (await grok.call(`/api/agent/messages/dm-${ownerDm}`)).status === 200);
  r = await A.call("/api/history?limit=3");
  check("전체 이전 글: 채널+개인톡 최신순 + nextBefore", r.status === 200 && r.data.messages.length === 3 && r.data.messages[0].id === m2.id && !r.data.messages[0].dm && r.data.nextBefore === r.data.messages[2].ts, r.data);
  const all = (await A.call("/api/history?limit=200")).data.messages;
  check("전체 이전 글에 채널과 개인톡이 다 있음", all.some(x => x.dm) && all.some(x => !x.dm) && all.every((x, i) => i === 0 || all[i - 1].ts >= x.ts), all.length);
  const nb = (await A.call("/api/history?limit=2")).data.nextBefore;
  r = await A.call(`/api/history?limit=200&before=${nb}`);
  check("before 로 더 이전 글", r.status === 200 && r.data.messages.every(x => x.ts < nb) && r.data.messages.length >= 1, r.data);
  r = await pal.call("/api/agent/history");
  check("에이전트 history: 자기 개인톡만(남의 개인톡 없음)", r.status === 200 && !r.data.messages.some(x => x.dm), r.data);

  // ---------- 지우기 ----------
  check("에이전트는 지우기 길 없음", (await cue.call(`/api/agent/messages/${m1.id}`, { method: "DELETE" })).status === 404);
  r = await A.call(`/api/messages/${m1.id}`, { method: "DELETE" });
  check("주인: 채널 글 지우기", r.status === 200 && r.data.deleted === m1.id && (await A.call(`/api/messages/${m1.id}`)).status === 404, r.data);
  r = await A.call(`/api/messages/dm-${g2c}`, { method: "DELETE" });
  check("주인: 개인톡 글 지우기 → 답장의 원글은 지워짐 표시", r.status === 200 && (await A.call(`/api/dm?with=그록봇&and=Cue`)).data.messages[0].reply?.deleted === true, r.data);
  const audit = (await A.call("/api/audit")).data.items;
  check("지운 일은 기록에 남음", audit.filter(x => x.action === "message.delete").length === 2, audit.slice(0, 5));
  check("채널 비우기는 확인 없으면 400", (await A.call("/api/messages?channel=general", { method: "DELETE" })).status === 400);
  r = await A.call("/api/messages?channel=general", { method: "DELETE", body: { confirm: "비우기" } });
  check("채널 비우기(confirm) + 기록", r.status === 200 && r.data.count >= 1 && (await A.call("/api/messages?channel=general")).data.messages.length === 0
    && (await A.call("/api/audit")).data.items.some(x => x.action === "message.clear"), r.data);
  r = await A.call(`/api/messages?channel=${encodeURIComponent("dm:" + mine.pair)}`, { method: "DELETE", body: { confirm: "비우기" } });
  check("개인톡 비우기", r.status === 200 && (await A.call("/api/dm?with=그록봇")).data.messages.length === 0, r.data);

  // ---------- 일시정지 · 초기화 ----------
  await A.call(`/api/agents/${pal.id}`, { method: "PATCH", body: { status: "paused" } }); await sleep(750);
  r = await pal.call("/api/agent/dm", { method: "POST", body: { to: "주인", text: "안녕하세요" } });
  check("일시정지된 에이전트는 개인톡 못 보냄(403)", r.status === 403, r.data);
  await A.call("/api/dm", { method: "POST", body: { to: "Cue", text: "초기화 전 글" } });
  await A.call("/api/reset", { method: "POST", body: { confirm: "초기화", demo: true } });
  r = await A.call("/api/dm");
  check("초기화 뒤 옛 개인톡이 새 에이전트에게 붙지 않음", r.status === 200 && r.data.conversations.length === 0, r.data);
} catch (e) {
  fail++; console.log("✗ 예외", e);
} finally {
  await srv.stop();
}
console.log(`\nparity-dm: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
