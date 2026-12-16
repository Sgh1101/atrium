// 데모 전용: 친구 · AI 일정 맞추기 (실제: src/parity/friends.js — 두 계정이 서로 내부 요청을 주고받는다)
// 데모에는 계정이 하나뿐이라, 체험 친구 "지우"의 쪽(답장·빈 시간·확정)을 여기서 흉내 낸다.
// 규칙은 실제와 같게: 친구에게는 내 글과 "비어 있는 시작 시각"만 간다(일정 이름·장소는 안 감), 양쪽이 확정해야 일정에 들어간다, 비밀값은 막는다.
import { addDays, kstDay } from "./srv/lib/time.js";

const STATUS_NAME = { asking: "빈 시간 알려줄지 기다리는 중", waiting: "친구 쪽 답 기다리는 중", proposed: "후보 중 고르기", none: "겹치는 시간 없음", picked: "확정 기다리는 중", agreed: "확정됨", declined: "취소됨" };
const DURS = [30, 60, 90, 120, 180], WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const mins = (t) => { const x = /^(\d\d):(\d\d)$/.exec(t || ""); return x ? +x[1] * 60 + +x[2] : null; };
export const slotText = (s) => { const [d, t] = s.split(" "); const [y, mo, da] = d.split("-").map(Number); return `${mo}/${da}(${WEEK[new Date(Date.UTC(y, mo - 1, da)).getUTCDay()]}) ${t}`; };
const pid = () => [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, "0")).join("");

/** 내 일정(확정·초안)과 겹치지 않는 시작 시각 (실제 freeStarts 와 같은 계산) */
function freeStarts(events, dayFrom, dayTo, winFrom, winTo, minutes, now = Date.now()) {
  const today = kstDay(now), nowMin = Math.floor(((now + 9 * 3600e3) % 86400e3) / 60000), busy = {};
  for (const e of events) if (e.day >= dayFrom && e.day <= dayTo && ["confirmed", "draft"].includes(e.status)) { const s = mins(e.time); (busy[e.day] ||= []).push(s == null ? [0, 1440] : [s, mins(e.endTime) ?? s + 60]); }
  const out = [], wf = mins(winFrom), wt = mins(winTo);
  for (let d = dayFrom; d <= dayTo; d = addDays(d, 1)) {
    if (d < today) continue;
    for (let t = wf; t + minutes <= wt; t += 30) {
      if (d === today && t < nowMin + 60) continue;
      if ((busy[d] || []).some(([a, z]) => t < z && t + minutes > a)) continue;
      out.push(`${d} ${hhmm(t)}`);
    }
  }
  return out;
}
function pickSlots(common) {
  const out = [], days = new Set();
  for (const s of common) { const d = s.slice(0, 10); if (!days.has(d)) { days.add(d); out.push(s); } if (out.length === 3) break; }
  for (const s of common) { if (out.length === 3) break; if (!out.includes(s)) out.push(s); }
  return out.sort();
}
/** 체험 친구의 (가짜) 바쁜 시간: 화·목 저녁, 토요일 오전. 실제 앱에서는 친구 계정의 일정으로 계산된다 */
const friendBusy = (s) => { const [d, t] = s.split(" "); const w = new Date(d + "T00:00:00Z").getUTCDay(), m = mins(t); return ((w === 2 || w === 4) && m >= 17 * 60 && m < 21 * 60) || (w === 6 && m < 13 * 60); };

const REPLIES = [
  [/밥|저녁|점심|약속|만나|보자|시간|언제|주말/, ["좋지! 내 AI한테 시간 맞춰 보라고 할게. 위에 [일정 맞추기] 눌러 줘 🙂", "나도 보고 싶었어. 일정 맞추기로 빈 시간 비교해 보자!"]],
  [/안녕|하이|ㅎㅇ|반가/, ["안녕! 나 지우야. (데모 체험 친구라 답은 미리 써 둔 예시야)"]],
  [/고마|땡큐|ㄱㅅ/, ["뭘~ 다음에 맛있는 거 사 줘 ㅋㅋ"]],
  [/.*/, ["오 그렇구나! 자세한 건 만나서 얘기하자.", "ㅋㅋ 알겠어. 약속 잡을 거면 [일정 맞추기] 눌러 줘!"]],
];
const replyTo = (t, n) => { const [, list] = REPLIES.find(([re]) => re.test(t)); return list[n % list.length]; };

/** 녹화한 친구 데이터로 처음 상태 만들기. 후보 시각은 오늘 기준으로 다시 계산한다 */
export function initFriends(G, FIX, events) {
  const list = G("/api/friends"), uid = list?.friends?.[0]?.uid;
  if (!uid) return { friends: [], frMsgs: {}, frRead: {}, meets: [], frN: 0 };
  const conv = G(`/api/friends/${uid}`);
  const f = { uid, name: conv.friend.name, status: "ok", shareFree: false, addedAt: conv.friend.addedAt };
  const msgs = conv.messages.map(m => ({ id: m.id, author: m.author, name: m.author === "friend" ? f.name : m.name, text: m.text, ts: m.ts }));
  const meets = conv.meets.map(m => {
    const x = { pid: m.pid, uid, mine: m.mine, title: m.title, minutes: m.minutes, dayFrom: kstDay(Date.now()), dayTo: addDays(kstDay(Date.now()), 6), winFrom: m.winFrom, winTo: m.winTo, status: m.status, choice: null, pickedByMe: false, eventId: null, updatedAt: m.updatedAt, slots: [] };
    x.slots = pickSlots(freeStarts(events, x.dayFrom, x.dayTo, x.winFrom, x.winTo, x.minutes).filter(s => !friendBusy(s)));
    if (!x.slots.length) x.status = "none";
    return x;
  });
  // 녹화된 "후보" 안내 줄도 새 후보 시각으로 바꾼다
  const last = msgs.findLast(m => m.author === "assist" && /둘 다 비는 시간이 있어요/.test(m.text));
  if (last && meets[0]?.slots.length) last.text = `${f.name}님 AI와 비교했더니 둘 다 비는 시간이 있어요: ${meets[0].slots.map(slotText).join(" · ")}. 위 카드에서 하나 골라 주세요.`;
  return { friends: [f], frMsgs: { [uid]: msgs }, frRead: {}, meets, frN: 0 };
}

/** /api/friends* · /api/meets/* 처리. 실제 route() 와 같은 응답 모양 */
export function friendsRoute(ctx, method, p, b, q) {
  const { S, HttpError, nid, now, later, audit, secretsIn, addEvent, owner, changed, rerender, hint } = ctx;
  if (!p.startsWith("/api/friends") && !p.startsWith("/api/meets/")) return null;
  const F = S.fr;
  const ok = (body) => ({ status: 200, body }), made = (body) => ({ status: 201, body });
  const friend = (uid) => F.friends.find(f => f.uid === uid) || null;
  const needFriend = (uid, live = true) => { const f = friend(uid); if (!f) throw new HttpError(404, "친구가 아니에요"); if (live && f.status !== "ok") throw new HttpError(409, `${f.name}님과는 친구가 끊겼어요`); return f; };
  const msgs = (uid) => (F.frMsgs[uid] ||= []);
  const add = (uid, author, text, name) => { const m = { id: nid("fr"), author, name: author === "owner" ? owner() : author === "friend" ? friend(uid)?.name : (name || "일정 비서"), text, ts: now() }; msgs(uid).push(m); return m; };
  const sys = (uid, t) => add(uid, "assist", t);
  const shapeMeet = (m) => ({ pid: m.pid, friend: friend(m.uid)?.name || "?", uid: m.uid, mine: m.mine, title: m.title, minutes: m.minutes, dayFrom: m.dayFrom, dayTo: m.dayTo, winFrom: m.winFrom, winTo: m.winTo,
    slots: m.slots.map(s => ({ at: s, label: slotText(s) })), status: m.status, statusName: STATUS_NAME[m.status] || m.status, choice: m.choice ? { at: m.choice, label: slotText(m.choice) } : null, pickedByMe: !!m.pickedByMe, eventId: m.eventId, updatedAt: m.updatedAt });
  const shapeFriend = (f) => {
    const l = msgs(f.uid), last = l.at(-1), read = F.frRead[f.uid] || 0;
    return { uid: f.uid, name: f.name, status: f.status, shareFree: f.shareFree, addedAt: f.addedAt, lastAt: last?.ts || null, last: last ? { name: last.name, text: last.text.slice(0, 80) } : null,
      unread: l.filter(m => m.id > read && m.author !== "owner").length, openMeets: F.meets.filter(m => m.uid === f.uid && ["asking", "proposed", "picked"].includes(m.status)).length };
  };
  const meetsFor = (uid) => F.meets.filter(m => m.uid === uid).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20).map(shapeMeet);
  const markRead = (uid) => { F.frRead[uid] = msgs(uid).at(-1)?.id || 0; };
  const needMeet = (id) => { const m = F.meets.find(x => x.pid === id); if (!m) throw new HttpError(404, "없는 약속이에요"); return m; };
  const touch = (m, o) => { Object.assign(m, o, { updatedAt: now() }); };
  const refresh = () => { changed("friends"); rerender(/^#\/friends/); };
  const myFree = (m) => freeStarts(S.events, m.dayFrom, m.dayTo, m.winFrom, m.winTo, m.minutes);

  if (p === "/api/friends" && method === "GET") return ok({ friends: F.friends.map(shapeFriend), meets: F.meets.filter(m => ["asking", "waiting", "proposed", "picked"].includes(m.status)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5).map(shapeMeet) });
  if (p === "/api/friends/code" && method === "POST") {
    audit("owner", "friend.code", { detail: "친구 코드 만듦(24시간, 한 번만) — 데모 코드" });
    return made({ code: "DEMO-CODE", expiresAt: now() + 864e5, share: `${owner()}님이 Atrium 친구 신청을 보냈어요. 앱 → 더보기 → 친구 → 코드 넣기: DEMO-CODE (24시간 안에)\n(웹 데모라 실제로 쓸 수 있는 코드는 아니에요)` });
  }
  if (p === "/api/friends/accept" && method === "POST") throw new HttpError(400, "웹 데모에는 체험 친구(지우)만 있어요. 실제 앱에서는 친구가 보낸 8자리 코드를 넣으면 서로 친구가 돼요");
  let m;
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})$/))) {
    const f = needFriend(m[1], false);
    if (method === "GET") { const l = msgs(f.uid); const before = +q.get("before") || null; const out = (before ? l.filter(x => x.id < before) : l).slice(-60); if (!before) markRead(f.uid); return ok({ friend: shapeFriend(f), messages: out, meets: meetsFor(f.uid) }); }
    if (method === "PATCH") { if (b.shareFree != null) { f.shareFree = !!b.shareFree; audit("owner", "friend.share", { detail: `${f.name}: 빈 시간 ${f.shareFree ? "자동으로 알려주기" : "물어보고 알려주기"}` }); } return ok({ friend: shapeFriend(f) }); }
    if (method === "DELETE") { F.friends = F.friends.filter(x => x !== f); delete F.frMsgs[f.uid]; F.meets = F.meets.filter(x => x.uid !== f.uid); audit("owner", "friend.remove", { detail: `${f.name}님과 친구 끊음(대화 지움)` }); hint("웹 데모: 위쪽 띠의 '처음 상태로'를 누르면 체험 친구가 다시 생겨요"); return ok({ ok: true }); }
  }
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/messages$/)) && method === "POST") {
    const f = needFriend(m[1]); const t = String(b.text ?? "").trim().slice(0, 2000); if (!t) throw new HttpError(400, "text(보낼 글)가 필요해요");
    const found = secretsIn(t);
    if (found.length) { audit("owner", "message.blocked", { result: "denied", detail: `친구 방에 ${found.join("·")} 같은 비밀값` }); throw new HttpError(422, `${found.join("·")} 같은 비밀값은 친구에게도 보내지 않아요`, { blocked: found }); }
    const msg = add(f.uid, "owner", t); markRead(f.uid);
    const n = F.frN = (F.frN || 0) + 1;
    later(1800, () => { if (friend(f.uid)?.status === "ok") { add(f.uid, "friend", replyTo(t, n)); refresh(); } });
    if (/밥|약속|만나|브런치|주말/.test(t)) later(4200, () => { if (friend(f.uid)?.status === "ok") { friendAsks(ctx, f.uid); refresh(); } });
    return made({ message: msg });
  }
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/meets$/)) && method === "GET") return ok({ meets: meetsFor(m[1]) });
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/meet$/)) && method === "POST") {
    const f = needFriend(m[1]);
    const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 60); if (!title) throw new HttpError(400, "약속 이름을 적어 주세요");
    const minutes = +(b.minutes || 60); if (!DURS.includes(minutes)) throw new HttpError(400, `길이는 ${DURS.join("·")}분 중 하나예요`);
    const days = +(b.days || 7); if (!Number.isInteger(days) || days < 1 || days > 31) throw new HttpError(400, "기간은 1~31일이에요");
    const winFrom = b.from || "10:00", winTo = b.to || "22:00";
    if (mins(winFrom) == null || mins(winTo) == null || mins(winTo) - mins(winFrom) < minutes) throw new HttpError(400, "시간대는 10:00~22:00 같은 모양이고, 약속 길이보다 길어야 해요");
    if (F.meets.filter(x => x.uid === f.uid && ["asking", "waiting", "proposed", "picked"].includes(x.status)).length >= 5) throw new HttpError(409, "진행 중인 약속이 5개예요. 먼저 정리해 주세요");
    const x = { pid: pid(), uid: f.uid, mine: true, title, minutes, dayFrom: kstDay(now()), dayTo: addDays(kstDay(now()), days - 1), winFrom, winTo, slots: [], status: "waiting", choice: null, pickedByMe: false, eventId: null, updatedAt: now() };
    const mine = myFree(x); if (!mine.length) throw new HttpError(409, "그 기간·시간대에 내 일정이 꽉 차 있어요. 기간이나 시간대를 넓혀 보세요");
    F.meets.push(x);
    sys(f.uid, `"${title}"(${minutes}분) 시간을 ${f.name}님 AI에게 물어봤어요. 내 일정 내용은 보내지 않고, ${x.dayFrom.slice(5)}~${x.dayTo.slice(5)} ${winFrom}~${winTo} 사이 빈 시각 ${mine.length}개만 보냈어요.`);
    sys(f.uid, `${f.name}님이 빈 시간을 알려줄지 정하는 중이에요. 정하면 여기 알려 드릴게요.`);
    audit("owner", "friend.meet.ask", { area: "schedule", detail: `${f.name}에게 "${title}" 빈 시간 ${mine.length}개 보냄(일정 내용 없음)` });
    later(3000, () => { // 체험 친구가 [빈 시간 알려주기]를 누른 것처럼
      if (x.status !== "waiting") return;
      const slots = pickSlots(myFree(x).filter(s => !friendBusy(s)));
      touch(x, { slots, status: slots.length ? "proposed" : "none" });
      sys(f.uid, slots.length ? `${f.name}님 AI와 비교했더니 둘 다 비는 시간이 있어요: ${slots.map(slotText).join(" · ")}. 위 카드에서 하나 골라 주세요.` : `"${title}": 둘 다 비는 시간이 없어요. 기간이나 시간대를 넓혀 다시 해 보세요.`);
      refresh();
    });
    return made({ meet: shapeMeet(x) });
  }
  if ((m = p.match(/^\/api\/meets\/([0-9a-f]{16})\/(share|pick|confirm|decline)$/)) && method === "POST") {
    const x = needMeet(m[1]), what = m[2], f = friend(x.uid);
    if (what === "pick") {
      needFriend(x.uid);
      if (!["proposed", "picked"].includes(x.status)) throw new HttpError(409, "지금 고를 수 있는 약속이 아니에요");
      if (!x.slots.includes(b.at)) throw new HttpError(400, "후보 중에서 골라 주세요");
      touch(x, { status: "picked", choice: b.at, pickedByMe: true });
      sys(f.uid, `"${x.title}" ${slotText(b.at)} 로 골랐어요. ${f.name}님이 확정하면 양쪽 일정에 들어가요.`);
      later(3000, () => { // 체험 친구가 확정
        if (x.status !== "picked" || !x.pickedByMe || x.choice !== b.at) return;
        const [day, time] = x.choice.split(" ");
        const r = addEvent("owner", { title: `${x.title} · ${f.name}`, day, time, endTime: hhmm(mins(time) + x.minutes), note: `${f.name}님과 AI 일정 맞추기로 정함` }, { source: "owner" });
        touch(x, { status: "agreed", eventId: r.event.id });
        sys(f.uid, `확정! "${x.title}" ${slotText(x.choice)} 를 내 일정에 넣었어요.`);
        audit("owner", "event.create", { area: "schedule", target: r.event.id, detail: `${x.title} · ${f.name} (친구와 일정 맞추기)` });
        refresh();
      });
      return ok({ meet: shapeMeet(x) });
    }
    if (what === "share") {
      if (x.mine || x.status !== "asking") throw new HttpError(409, "지금 알려줄 약속이 아니에요");
      const slots = pickSlots(myFree(x).filter(s => !friendBusy(s)));
      touch(x, { slots, status: slots.length ? "proposed" : "none" });
      sys(x.uid, slots.length ? `내 일정과 비교했어요. "${x.title}" 둘 다 비는 시간: ${slots.map(slotText).join(" · ")}` : `"${x.title}": 내 일정과 겹치지 않는 시간이 없었어요.`);
      audit("owner", "friend.meet.share", { area: "schedule", detail: `${f?.name}에게 "${x.title}" 겹치는 후보 ${slots.length}개 알려줌(일정 내용 없음)` });
      return ok({ meet: shapeMeet(x) });
    }
    if (what === "confirm") throw new HttpError(409, "친구가 고른 시간이 있어야 확정할 수 있어요");
    if (["agreed", "declined"].includes(x.status)) throw new HttpError(409, "이미 끝난 약속이에요");
    touch(x, { status: "declined" }); sys(x.uid, `"${x.title}" 약속 맞추기를 그만뒀어요.`);
    return ok({ meet: shapeMeet(x) });
  }
  return null;
}

/** 체험 친구가 먼저 약속을 물어오는 경우(빈 시간 알려주기 체험용): 친구에게 "약속" 이야기를 하면 생긴다 */
export function friendAsks(ctx, uid) {
  const { S, now } = ctx; const F = S.fr; const f = F.friends.find(x => x.uid === uid);
  if (!f || F.meets.some(m => m.uid === uid && m.status === "asking")) return;
  F.meets.push({ pid: pid(), uid, mine: false, title: "주말 브런치", minutes: 90, dayFrom: kstDay(now()), dayTo: addDays(kstDay(now()), 6), winFrom: "10:00", winTo: "14:00", slots: [], status: "asking", choice: null, pickedByMe: false, eventId: null, updatedAt: now() });
  (F.frMsgs[uid] ||= []).push({ id: (S.seq.fr = (S.seq.fr || 0) + 1), author: "assist", name: "일정 비서", text: `${f.name}님 AI가 "주말 브런치"(90분) 약속 시간을 물어봐요. [빈 시간 알려주기]를 누르면 일정 내용은 보내지 않고 둘 다 비는 후보 3개만 골라 양쪽에 보여 줘요.`, ts: now() });
}
