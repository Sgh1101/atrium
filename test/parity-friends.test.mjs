// 친구 · AI 일정 맞추기 시험: 서로 다른 두 계정(App DO)이 친구 코드로 이어지고, 일정 내용 없이 빈 시간만 비교해 약속을 잡는다.
import { startServer, client } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 500)}`); };
const kst = (d = 0) => new Date(Date.now() + 9 * 3600e3 + d * 86400e3).toISOString().slice(0, 10);

const srv = await startServer();
try {
  const base = srv.url, A = client(base), B = client(base), C = client(base);
  const signup = (c, name, login) => c.call("/api/auth/signup/password", { method: "POST", body: { name, login, password: "correct-horse-9", demo: false, consent: { terms: true, privacy: true, age14: true } } });
  for (const [c, n, l] of [[A, "주인", "owner2"], [B, "민수", "minsu01"], [C, "지우", "jiwoo01"]]) { const r = await signup(c, n, l); check(`가입 ${n}`, r.status === 200 || r.status === 201, r.data); }
  let r = await A.call("/api/agents/connect", { method: "POST", body: { name: "봇" } });
  const botCode = (await fetch(`${base}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: r.data.code }) }).then(x => x.json())).code;

  // ---------- 친구 맺기 ----------
  const code = (await A.call("/api/friends/code", { method: "POST", body: {} })).data.code;
  check("친구 코드 모양", /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code || ""), code);
  check("내 코드는 못 넣음", (await A.call("/api/friends/accept", { method: "POST", body: { code } })).status === 400);
  r = await B.call("/api/friends/accept", { method: "POST", body: { code } });
  check("민수가 코드 넣으면 친구", r.status === 201 && r.data.friend?.name === "주인", r);
  check("한 번 쓴 코드는 끝", (await C.call("/api/friends/accept", { method: "POST", body: { code } })).status === 404);
  check("CSRF 헤더 없으면 거절", (await B.call("/api/friends/accept", { method: "POST", body: { code }, csrf: false })).status === 403);
  const fa = (await A.call("/api/friends")).data.friends, fb = (await B.call("/api/friends")).data.friends;
  check("양쪽 목록에 서로 보임", fa.map(f => f.name).join() === "민수" && fb.map(f => f.name).join() === "주인", { fa, fb });
  check("친구 아닌 지우는 빈 목록", (await C.call("/api/friends")).data.friends.length === 0);
  const aUid = fa[0].uid, bUid = fb[0].uid;

  // ---------- 친구 방 대화 ----------
  r = await A.call(`/api/friends/${aUid}/messages`, { method: "POST", body: { text: "민수야 이번 주에 밥 먹자" } });
  check("친구에게 글 보냄", r.status === 201, r.data);
  let onB = (await B.call(`/api/friends/${bUid}`)).data;
  const got = onB.messages.find(m => m.text === "민수야 이번 주에 밥 먹자");
  check("민수 쪽에 주인 이름으로 보임", got?.author === "friend" && got?.name === "주인", got);
  check("읽으면 안 읽은 수 0", (await B.call("/api/friends")).data.friends[0].unread === 0);
  r = await B.call(`/api/friends/${bUid}/messages`, { method: "POST", body: { text: "좋아! 내 카드 4111 1111 1111 1111 로 계산할게" } });
  check("카드 번호는 친구에게도 안 감", r.status === 422, r);
  check("주인 쪽에 카드 번호 없음", !(await A.call(`/api/friends/${aUid}`)).data.messages.some(m => /4111/.test(m.text)));
  const pend = await (await fetch(`${base}/api/pending`, { headers: { "x-entry-code": botCode } })).json();
  check("연결된 봇의 받을 글에 친구 방 글 없음", !JSON.stringify(pend).includes("밥 먹자"), pend);
  const hist = await fetch(`${base}/api/agent/history`, { headers: { "x-entry-code": botCode } }).then(x => x.text());
  check("봇의 기록에도 없음", !hist.includes("밥 먹자"));
  r = await C.call(`/api/friends/${aUid}/messages`, { method: "POST", body: { text: "끼어들기" }, headers: { "x-atrium-from": aUid } });
  check("바깥에서 내부 헤더 붙여도 친구 아닌 지우는 못 씀", r.status === 404, r);
  r = await fetch(`${base}/internal/friend/msg`, { method: "POST", headers: { "x-atrium-internal": "1", "x-atrium-from": bUid, "content-type": "application/json" }, body: "{}" });
  check("내부 길은 바깥에서 안 열림", r.status !== 200 || !(await r.text()).includes('"ok":true'));

  // ---------- AI 일정 맞추기 ----------
  const d1 = kst(1), d2 = kst(2);
  await A.call("/api/events", { method: "POST", body: { title: "비밀 병원 예약", day: d1, time: "18:00", endTime: "20:00" } });
  await B.call("/api/events", { method: "POST", body: { title: "학원", day: d1, time: "19:00", endTime: "21:00" } });
  await B.call("/api/events", { method: "POST", body: { title: "가족 여행", day: d2 } }); // 종일 → 그날 통째로 막힘
  r = await A.call(`/api/friends/${aUid}/meet`, { method: "POST", body: { title: "저녁", minutes: 60, days: 4, from: "18:00", to: "22:00" } });
  check("일정 맞추기 시작 → 민수 허락 기다림", r.status === 201 && r.data.meet?.status === "waiting", r.data);
  const pid = r.data.meet?.pid;
  const bm = (await B.call(`/api/friends/${bUid}/meets`)).data.meets[0];
  check("민수 쪽은 asking", bm?.status === "asking", bm);
  check("주인의 일정 이름은 민수 쪽에 안 감", !JSON.stringify((await B.call(`/api/friends/${bUid}`)).data).includes("병원"));
  r = await B.call(`/api/meets/${pid}/share`, { method: "POST", body: {} });
  const slots = (r.data.meet?.slots || []).map(s => s.at);
  check("빈 시간 알려주기 → 후보 1~3개", r.status === 200 && slots.length >= 1 && slots.length <= 3, r.data);
  check("민수 종일 일정 날은 빠짐", slots.every(s => !s.startsWith(d2)), slots);
  check(`${d1} 은 둘 다 비는 21:00 만`, slots.filter(s => s.startsWith(d1)).every(s => s.slice(11) === "21:00"), slots);
  const am = (await A.call(`/api/friends/${aUid}/meets`)).data.meets[0];
  check("양쪽이 같은 후보", am.status === "proposed" && JSON.stringify(am.slots.map(s => s.at)) === JSON.stringify(slots), am);
  check("후보 밖은 못 고름", (await A.call(`/api/meets/${pid}/pick`, { method: "POST", body: { at: "2099-01-01 10:00" } })).status === 400);
  r = await A.call(`/api/meets/${pid}/pick`, { method: "POST", body: { at: slots[0] } });
  check("고르기", r.data.meet?.status === "picked", r.data);
  check("고른 사람이 혼자 확정 못 함", (await A.call(`/api/meets/${pid}/confirm`, { method: "POST", body: {} })).status === 409);
  r = await B.call(`/api/meets/${pid}/confirm`, { method: "POST", body: {} });
  check("민수가 확정", r.status === 200 && r.data.meet?.status === "agreed", r.data);
  const [day, time] = (slots[0] || " ").split(" ");
  for (const [x, who] of [[A, "민수"], [B, "주인"]]) {
    const ev = (await x.call(`/api/events?from=${day}&to=${day}`)).data.events?.find(e => e.time === time);
    check(`양쪽 일정에 들어감(${who})`, ev?.title === `저녁 · ${who}`, ev);
  }
  check("기록에 남음", JSON.stringify((await A.call("/api/audit")).data).includes("빈 시간"));
  check("홈 목록용 진행 중 약속 없음(확정됨)", (await A.call("/api/friends")).data.meets.length === 0);

  // ---------- 자동으로 알려주기 · 끊기 · 탈퇴 ----------
  await B.call(`/api/friends/${bUid}`, { method: "PATCH", body: { shareFree: true } });
  r = await A.call(`/api/friends/${aUid}/meet`, { method: "POST", body: { title: "커피", minutes: 30, days: 3, from: "10:00", to: "12:00" } });
  check("자동이면 바로 후보", r.data.meet?.status === "proposed", r.data);
  check("내보내기에 친구 표 포함", !!(await A.call("/api/export")).data?.hubParity?.fr_friends);
  check("친구 끊기", (await A.call(`/api/friends/${aUid}`, { method: "DELETE" })).status === 200);
  check("내 목록에서 빠짐", (await A.call("/api/friends")).data.friends.length === 0);
  const fb2 = (await B.call("/api/friends")).data.friends[0];
  check("민수 쪽은 끊김 표시", fb2?.status === "gone", fb2);
  check("끊기면 못 보냄", (await B.call(`/api/friends/${bUid}/messages`, { method: "POST", body: { text: "안녕?" } })).status === 409);

  // 지우-민수 친구 → 지우 탈퇴 → 민수 쪽 끊김
  const c2 = (await C.call("/api/friends/code", { method: "POST", body: {} })).data.code;
  await B.call("/api/friends/accept", { method: "POST", body: { code: c2 } });
  r = await C.call("/api/auth/delete", { method: "POST", body: { confirm: "탈퇴", password: "correct-horse-9" } });
  check("지우 탈퇴", r.status === 200, r);
  const jw = (await B.call("/api/friends")).data.friends.find(f => f.name === "지우");
  check("탈퇴하면 친구 쪽은 끊김", jw?.status === "gone", jw);
} finally { await srv.stop(); }
console.log(`\nfriends: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
