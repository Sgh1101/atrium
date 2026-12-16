// 친구 — 다른 Atrium 사용자와 대화하고, 서로의 AI(일정 비서)가 약속 시간을 맞춘다. (phase1 에서 옮겨 옴)
//
// 지키는 것
//   - 친구 맺기는 한쪽이 만든 8자리 친구 코드(24시간, 한 번만)를 다른 쪽이 넣어야만 된다. 양쪽 모두 상대를 목록에서 본다.
//   - 친구에게 가는 것은 (1) 내가 친구 방에 쓴 글 (2) 일정 맞추기 때 "비어 있는 시작 시각" 목록뿐이다. 일정 이름·장소·메모는 보내지 않는다.
//   - 내 빈 시간은 기본으로 "물어보고 알려주기": 친구 AI가 물으면 내가 [빈 시간 알려주기]를 눌러야 비교한다. 친구별로 "자동으로 알려주기"를 켤 수 있다.
//   - 약속은 양쪽 주인이 모두 확정해야 각자 일정에 들어간다. 넣기 직전에 다시 빈지 확인한다.
//   - 친구 방 글은 따로 표(fr_msgs)에 둔다. 연결된 외부 에이전트(봇)의 길(/api/agent/*)에는 이 표를 읽는 길이 없다.
//   - 비밀값(비밀번호·카드번호 등)은 친구 방에서도 막는다.
// 계정(App DO)끼리는 워커를 거치지 않고 내부 요청으로만 오간다. x-atrium-from 은 워커가 바깥 요청에서 지우는 헤더라 다른 App DO 만 넣을 수 있다.
import { secretsIn } from "../channels.js";
import { kstDay, addDays } from "../lib/time.js";
import { sha256hex } from "../lib/crypto.js";

const OWNER = { type: "owner", id: null, name: "나" };
const UID_RE = /^[a-z0-9]{6,16}$/, SLOT_RE = /^\d{4}-\d\d-\d\d \d\d:\d\d$/, PID_RE = /^[0-9a-f]{16}$/;
const MAX_FRIENDS = 200, DURS = [30, 60, 90, 120, 180], STEP = 30, MAX_TEXT = 2000;
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, n);
const text = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const mins = (t) => { const x = /^(\d\d):(\d\d)$/.exec(t || ""); return x ? +x[1] * 60 + +x[2] : null; };
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
export const slotText = (s) => { const [d, t] = s.split(" "); const [y, mo, da] = d.split("-").map(Number); return `${mo}/${da}(${WEEK[new Date(Date.UTC(y, mo - 1, da)).getUTCDay()]}) ${t}`; };
const toJson = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
// 상태: asking(친구 AI가 물어봄, 내 허락 기다림) · waiting(내가 물어보고 답 기다림) · proposed(겹치는 후보 있음) · none(겹치는 시간 없음)
//       picked(누가 하나 고름, 확정 기다림) · agreed(양쪽 일정에 들어감) · declined(거절·취소)
const STATUS_NAME = { asking: "빈 시간 알려줄지 기다리는 중", waiting: "친구 쪽 답 기다리는 중", proposed: "후보 중 고르기", none: "겹치는 시간 없음", picked: "확정 기다리는 중", agreed: "확정됨", declined: "취소됨" };

export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  q("CREATE TABLE IF NOT EXISTS fr_friends(uid TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ok', share_free INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL)");
  q("CREATE TABLE IF NOT EXISTS fr_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, author TEXT NOT NULL, name TEXT, text TEXT NOT NULL, ts INTEGER NOT NULL)");
  q("CREATE INDEX IF NOT EXISTS fr_msgs_uid ON fr_msgs(uid, id)");
  q("CREATE TABLE IF NOT EXISTS fr_read(uid TEXT PRIMARY KEY, last_id INTEGER NOT NULL)");
  q(`CREATE TABLE IF NOT EXISTS fr_meets(pid TEXT PRIMARY KEY, friend_uid TEXT NOT NULL, mine INTEGER NOT NULL, title TEXT NOT NULL, minutes INTEGER NOT NULL,
     day_from TEXT NOT NULL, day_to TEXT NOT NULL, win_from TEXT NOT NULL, win_to TEXT NOT NULL, their_free TEXT, slots TEXT NOT NULL DEFAULT '[]',
     status TEXT NOT NULL, choice TEXT, picked_by TEXT, event_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
}

const bad = (c, status, msg) => new c.HttpError(status, msg);
const friend = (app, uid) => app.sql.exec("SELECT * FROM fr_friends WHERE uid = ?", String(uid || "")).toArray()[0] || null;
function needFriend(app, c, uid, { live = true } = {}) {
  const f = friend(app, uid); if (!f) throw bad(c, 404, "친구가 아니에요");
  if (live && f.status !== "ok") throw bad(c, 409, `${f.name}님과는 친구가 끊겼어요`);
  return f;
}
const lastRead = (app, uid) => app.sql.exec("SELECT last_id FROM fr_read WHERE uid = ?", uid).toArray()[0]?.last_id || 0;
const markRead = (app, uid) => { const top = app.sql.exec("SELECT MAX(id) AS id FROM fr_msgs WHERE uid = ?", uid).one().id || 0; app.sql.exec("INSERT INTO fr_read(uid,last_id) VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET last_id = excluded.last_id", uid, top); };
function shapeFriend(app, f) {
  const last = app.sql.exec("SELECT * FROM fr_msgs WHERE uid = ? ORDER BY id DESC LIMIT 1", f.uid).toArray()[0];
  const unread = app.sql.exec("SELECT COUNT(*) AS n FROM fr_msgs WHERE uid = ? AND id > ? AND author != 'owner'", f.uid, lastRead(app, f.uid)).one().n;
  const open = app.sql.exec(`SELECT COUNT(*) AS n FROM fr_meets WHERE friend_uid = ? AND status IN ('asking','proposed','picked')`, f.uid).one().n;
  return { uid: f.uid, name: f.name, status: f.status, shareFree: !!f.share_free, addedAt: f.added_at, lastAt: last?.ts || null,
    last: last ? { name: msgName(app, last, f), text: last.text.slice(0, 80) } : null, unread, openMeets: open };
}
export const friendList = (app) => app.sql.exec("SELECT * FROM fr_friends ORDER BY added_at").toArray().map(f => shapeFriend(app, f));
const msgName = (app, m, f) => m.author === "owner" ? app.ownerName() : m.author === "friend" ? (f?.name || m.name || "친구") : (m.name || "일정 비서");
const shapeMsg = (app, m, f) => ({ id: m.id, author: m.author, name: msgName(app, m, f), text: m.text, ts: m.ts });
function sysLine(app, uid, t, name = "일정 비서") { app.sql.exec("INSERT INTO fr_msgs(uid,author,name,text,ts) VALUES(?,?,?,?,?)", uid, "assist", name, t, Date.now()); }
const audit = (app, action, detail, area = null) => app.audit(OWNER, action, { area, detail });

// ---------- 계정끼리 내부 요청 ----------
async function toFriend(app, c, uid, path, body) {
  const stub = app.env.APP.get(app.env.APP.idFromName("user:" + uid));
  const r = await stub.fetch(new Request("https://atrium.internal" + path, { method: "POST",
    headers: { "x-atrium-internal": "1", "x-atrium-user": uid, "x-atrium-from": app.meta("user"), "x-atrium-from-name": encodeURIComponent(app.ownerName()), "content-type": "application/json" },
    body: JSON.stringify(body || {}) }));
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw bad(c, r.status === 404 || r.status === 410 ? 409 : 502, j.error ? `친구 쪽: ${j.error}` : "친구에게 전하지 못했어요");
  return j;
}

// ---------- 친구 코드 · 맺기 · 끊기 ----------
async function friendCode(app, c) {
  const code = app.newCode(), expires = Date.now() + 24 * 3600 * 1000;
  const r = await app.env.AUTH.get(app.env.AUTH.idFromName("auth")).fetch(new Request("https://atrium.internal/internal/friend/register", { method: "POST", headers: { "x-atrium-internal": "1", "content-type": "application/json" },
    body: JSON.stringify({ hash: await sha256hex("friend:" + code), userId: app.meta("user"), expires }) }));
  if (!r.ok) throw bad(c, 500, "친구 코드를 만들지 못했어요");
  audit(app, "friend.code", "친구 코드 만듦(24시간, 한 번만)");
  const pretty = `${code.slice(0, 4)}-${code.slice(4)}`;
  return { code: pretty, expiresAt: expires, share: `${app.ownerName()}님이 Atrium 친구 신청을 보냈어요. 앱 → 더보기 → 친구 → 코드 넣기: ${pretty} (24시간 안에)\n${c.url.origin}` };
}
function addFriend(app, c, uid, name) {
  if (!UID_RE.test(String(uid || ""))) throw bad(c, 400, "친구 id 가 이상해요");
  if (uid === app.meta("user")) throw bad(c, 400, "내 친구 코드예요. 친구에게 보내 주세요");
  const cur = friend(app, uid), nm = oneLine(name, 40) || "친구";
  if (!cur && app.sql.exec("SELECT COUNT(*) AS n FROM fr_friends").one().n >= MAX_FRIENDS) throw bad(c, 409, `친구는 ${MAX_FRIENDS}명까지예요`);
  app.tx(() => {
    if (cur) app.sql.exec("UPDATE fr_friends SET status = 'ok', name = ? WHERE uid = ?", nm, uid);
    else app.sql.exec("INSERT INTO fr_friends(uid,name,added_at) VALUES(?,?,?)", uid, nm, Date.now());
    sysLine(app, uid, `${nm}님과 친구가 됐어요. 일정 맞추기를 누르면 서로의 AI가 일정 내용 없이 빈 시간만 비교해 약속 후보를 골라 줘요.`);
    audit(app, "friend.add", `${nm}님과 친구`);
  });
  return { friend: shapeFriend(app, friend(app, uid)) };
}
function friendGone(app, uid) { // 상대가 끊거나 탈퇴: 내 쪽 대화는 남기되 더 보낼 수 없게
  const f = friend(app, uid); if (!f) return;
  app.sql.exec("UPDATE fr_friends SET status = 'gone' WHERE uid = ?", f.uid);
  app.sql.exec("UPDATE fr_meets SET status = 'declined', their_free = NULL, updated_at = ? WHERE friend_uid = ? AND status NOT IN ('agreed','declined')", Date.now(), f.uid);
  sysLine(app, f.uid, `${f.name}님과 친구가 끊겼어요. 지난 대화는 남아 있어요.`);
}
async function removeFriend(app, c, uid) {
  const f = needFriend(app, c, uid, { live: false });
  await toFriend(app, c, f.uid, "/internal/friend/remove", {}).catch(() => null); // 상대가 없어도(탈퇴) 내 쪽은 정리
  app.tx(() => {
    for (const t of ["fr_friends", "fr_read"]) app.sql.exec(`DELETE FROM ${t} WHERE uid = ?`, f.uid);
    app.sql.exec("DELETE FROM fr_msgs WHERE uid = ?", f.uid);
    app.sql.exec("DELETE FROM fr_meets WHERE friend_uid = ?", f.uid);
    audit(app, "friend.remove", `${f.name}님과 친구 끊음(대화 지움)`);
  });
  return { ok: true };
}
/** 탈퇴 직전: 친구들에게 알린다(실패해도 탈퇴는 계속) */
export async function beforeDelete(app) {
  for (const f of app.sql.exec("SELECT uid FROM fr_friends WHERE status = 'ok'").toArray()) await toFriend(app, { HttpError: Error }, f.uid, "/internal/friend/remove", {}).catch(() => null);
}

// ---------- 친구 방 글 ----------
async function friendSay(app, c, uid, b) {
  const f = needFriend(app, c, uid);
  const t = text(b.text, MAX_TEXT); if (!t) throw bad(c, 400, "text(보낼 글)가 필요해요");
  const found = secretsIn(t);
  if (found.length) { app.audit(OWNER, "message.blocked", { result: "denied", detail: `친구 방에 ${found.join("·")} 같은 비밀값` }); throw new c.HttpError(422, `${found.join("·")} 같은 비밀값은 친구에게도 보내지 않아요`, { blocked: found }); }
  await toFriend(app, c, f.uid, "/internal/friend/msg", { text: t });
  const r = app.sql.exec("INSERT INTO fr_msgs(uid,author,text,ts) VALUES(?,?,?,?) RETURNING *", f.uid, "owner", t, Date.now()).one();
  markRead(app, f.uid);
  return { message: shapeMsg(app, r, f) };
}
function listMsgs(app, f, before = null, limit = 60) {
  const rows = app.sql.exec(`SELECT * FROM fr_msgs WHERE uid = ? ${before ? "AND id < ?" : ""} ORDER BY id DESC LIMIT ?`, ...(before ? [f.uid, before, limit] : [f.uid, limit])).toArray().reverse();
  return rows.map(m => shapeMsg(app, m, f));
}

// ---------- 빈 시간 ----------
/** 내 일정(확정·초안)과 겹치지 않는 시작 시각들. 시간 없는 일정(종일)은 그날을 통째로 막는다 */
export function freeStarts(app, dayFrom, dayTo, winFrom, winTo, minutes, now = Date.now()) {
  const today = kstDay(now), nowMin = Math.floor(((now + 9 * 3600e3) % 86400e3) / 60000);
  const busy = {};
  for (const e of app.sql.exec("SELECT day, time, end_time FROM events WHERE day >= ? AND day <= ? AND status IN ('confirmed','draft')", dayFrom, dayTo).toArray()) {
    const s = mins(e.time); (busy[e.day] ||= []).push(s == null ? [0, 1440] : [s, mins(e.end_time) ?? s + 60]);
  }
  const out = [], wf = mins(winFrom), wt = mins(winTo);
  for (let d = dayFrom; d <= dayTo; d = addDays(d, 1)) {
    if (d < today) continue;
    for (let t = wf; t + minutes <= wt; t += STEP) {
      if (d === today && t < nowMin + 60) continue; // 지금부터 한 시간 안은 빼기
      if ((busy[d] || []).some(([a, z]) => t < z && t + minutes > a)) continue;
      out.push(`${d} ${hhmm(t)}`);
    }
  }
  return out;
}
export function pickSlots(common) { // 서로 다른 날의 이른 시각부터 3개, 모자라면 남은 것에서
  const out = [], days = new Set();
  for (const s of common) { const d = s.slice(0, 10); if (!days.has(d)) { days.add(d); out.push(s); } if (out.length === 3) break; }
  for (const s of common) { if (out.length === 3) break; if (!out.includes(s)) out.push(s); }
  return out.sort();
}
const meetRow = (app, pid) => app.sql.exec("SELECT * FROM fr_meets WHERE pid = ?", String(pid || "")).toArray()[0] || null;
function needMeet(app, c, pid) { const m = meetRow(app, pid); if (!m) throw bad(c, 404, "없는 약속이에요"); return m; }
export function shapeMeet(app, m) {
  const f = friend(app, m.friend_uid);
  return { pid: m.pid, friend: f?.name || "?", uid: m.friend_uid, mine: !!m.mine, title: m.title, minutes: m.minutes, dayFrom: m.day_from, dayTo: m.day_to, winFrom: m.win_from, winTo: m.win_to,
    slots: toJson(m.slots).map(s => ({ at: s, label: slotText(s) })), status: m.status, statusName: STATUS_NAME[m.status] || m.status,
    choice: m.choice ? { at: m.choice, label: slotText(m.choice) } : null, pickedByMe: m.picked_by === "me", eventId: m.event_id, updatedAt: m.updated_at };
}
const meetsFor = (app, uid) => app.sql.exec("SELECT * FROM fr_meets WHERE friend_uid = ? ORDER BY created_at DESC LIMIT 20", uid).toArray().map(m => shapeMeet(app, m));
/** 홈 카드용: 진행 중인 약속 */
export const openMeets = (app) => app.sql.exec("SELECT * FROM fr_meets WHERE status IN ('asking','waiting','proposed','picked') ORDER BY updated_at DESC LIMIT 5").toArray().map(m => shapeMeet(app, m));
function meetInput(c, b) {
  const title = oneLine(b.title, 60); if (!title) throw bad(c, 400, "약속 이름을 적어 주세요");
  const minutes = Number(b.minutes || 60); if (!DURS.includes(minutes)) throw bad(c, 400, `길이는 ${DURS.join("·")}분 중 하나예요`);
  const days = Number(b.days || 7); if (!Number.isInteger(days) || days < 1 || days > 31) throw bad(c, 400, "기간은 1~31일이에요");
  const winFrom = b.from || "10:00", winTo = b.to || "22:00";
  if (mins(winFrom) == null || mins(winTo) == null || mins(winTo) - mins(winFrom) < minutes) throw bad(c, 400, "시간대는 10:00~22:00 같은 모양이고, 약속 길이보다 길어야 해요");
  const dayFrom = kstDay(Date.now()); return { title, minutes, dayFrom, dayTo: addDays(dayFrom, days - 1), winFrom, winTo };
}

// ---------- 일정 맞추기: 내가 시작 ----------
async function startMeet(app, c, uid, b) {
  const f = needFriend(app, c, uid), v = meetInput(c, b);
  if (app.sql.exec("SELECT COUNT(*) AS n FROM fr_meets WHERE friend_uid = ? AND status IN ('asking','waiting','proposed','picked')", f.uid).one().n >= 5) throw bad(c, 409, "진행 중인 약속이 5개예요. 먼저 정리해 주세요");
  const mine = freeStarts(app, v.dayFrom, v.dayTo, v.winFrom, v.winTo, v.minutes);
  if (!mine.length) throw bad(c, 409, "그 기간·시간대에 내 일정이 꽉 차 있어요. 기간이나 시간대를 넓혀 보세요");
  const pid = [...crypto.getRandomValues(new Uint8Array(8))].map(x => x.toString(16).padStart(2, "0")).join(""), now = Date.now();
  const ans = await toFriend(app, c, f.uid, "/internal/friend/meet/ask", { pid, ...v, free: mine });
  app.tx(() => {
    app.sql.exec("INSERT INTO fr_meets(pid,friend_uid,mine,title,minutes,day_from,day_to,win_from,win_to,status,created_at,updated_at) VALUES(?,?,1,?,?,?,?,?,?,'waiting',?,?)", pid, f.uid, v.title, v.minutes, v.dayFrom, v.dayTo, v.winFrom, v.winTo, now, now);
    sysLine(app, f.uid, `"${v.title}"(${v.minutes}분) 시간을 ${f.name}님 AI에게 물어봤어요. 내 일정 내용은 보내지 않고, ${v.dayFrom.slice(5)}~${v.dayTo.slice(5)} ${v.winFrom}~${v.winTo} 사이 빈 시각 ${mine.length}개만 보냈어요.`);
    audit(app, "friend.meet.ask", `${f.name}에게 "${v.title}" 빈 시간 ${mine.length}개 보냄(일정 내용 없음)`, "schedule");
  });
  if (ans.slots) applyAnswer(app, c, f, pid, ans.slots);
  else sysLine(app, f.uid, `${f.name}님이 빈 시간을 알려줄지 정하는 중이에요. 정하면 여기 알려 드릴게요.`);
  return { meet: shapeMeet(app, meetRow(app, pid)) };
}
function applyAnswer(app, c, f, pid, slots, declined = false) {
  const m = needMeet(app, c, pid);
  if (declined) { app.sql.exec("UPDATE fr_meets SET status = 'declined', updated_at = ? WHERE pid = ?", Date.now(), pid); sysLine(app, f.uid, `${f.name}님이 "${m.title}" 빈 시간 비교를 거절했어요.`); return; }
  const ok = (Array.isArray(slots) ? slots : []).filter(s => SLOT_RE.test(s)).slice(0, 3);
  app.sql.exec("UPDATE fr_meets SET slots = ?, status = ?, updated_at = ? WHERE pid = ?", JSON.stringify(ok), ok.length ? "proposed" : "none", Date.now(), pid);
  sysLine(app, f.uid, ok.length ? `${f.name}님 AI와 비교했더니 둘 다 비는 시간이 있어요: ${ok.map(slotText).join(" · ")}. 위 카드에서 하나 골라 주세요.` : `"${m.title}": 둘 다 비는 시간이 없어요. 기간이나 시간대를 넓혀 다시 해 보세요.`);
}
// ---------- 일정 맞추기: 친구 AI가 물어봄 ----------
function meetAsked(app, c, f, b) {
  const pid = String(b.pid || ""); if (!PID_RE.test(pid) || meetRow(app, pid)) throw bad(c, 400, "약속 번호가 이상해요");
  const title = oneLine(b.title, 60) || "약속", minutes = DURS.includes(+b.minutes) ? +b.minutes : 60;
  const free = (Array.isArray(b.free) ? b.free : []).filter(s => SLOT_RE.test(s)).slice(0, 2000);
  const dayFrom = String(b.dayFrom).slice(0, 10), dayTo = String(b.dayTo).slice(0, 10), winFrom = String(b.winFrom).slice(0, 5), winTo = String(b.winTo).slice(0, 5);
  if (!/^\d{4}-\d\d-\d\d$/.test(dayFrom) || !/^\d{4}-\d\d-\d\d$/.test(dayTo) || mins(winFrom) == null || mins(winTo) == null) throw bad(c, 400, "약속 범위가 이상해요");
  const now = Date.now();
  app.sql.exec("INSERT INTO fr_meets(pid,friend_uid,mine,title,minutes,day_from,day_to,win_from,win_to,their_free,status,created_at,updated_at) VALUES(?,?,0,?,?,?,?,?,?,?,'asking',?,?)",
    pid, f.uid, title, minutes, dayFrom, dayTo, winFrom, winTo, JSON.stringify(free), now, now);
  if (f.share_free) return { slots: compareMine(app, c, pid, true) };
  sysLine(app, f.uid, `${f.name}님 AI가 "${title}"(${minutes}분) 약속 시간을 물어봐요. [빈 시간 알려주기]를 누르면 일정 내용은 보내지 않고 둘 다 비는 후보 3개만 골라 양쪽에 보여 줘요.`);
  return { waiting: true };
}
function compareMine(app, c, pid, auto = false) {
  const m = needMeet(app, c, pid), f = friend(app, m.friend_uid), theirs = new Set(toJson(m.their_free));
  const common = freeStarts(app, m.day_from, m.day_to, m.win_from, m.win_to, m.minutes).filter(s => theirs.has(s));
  const slots = pickSlots(common);
  app.sql.exec("UPDATE fr_meets SET slots = ?, status = ?, their_free = NULL, updated_at = ? WHERE pid = ?", JSON.stringify(slots), slots.length ? "proposed" : "none", Date.now(), pid);
  sysLine(app, m.friend_uid, slots.length ? `${auto ? "자동으로 " : ""}내 일정과 비교했어요. "${m.title}" 둘 다 비는 시간: ${slots.map(slotText).join(" · ")}` : `"${m.title}": 내 일정과 겹치지 않는 시간이 없었어요.`);
  audit(app, "friend.meet.share", `${f?.name}에게 "${m.title}" 겹치는 후보 ${slots.length}개 알려줌(일정 내용 없음)`, "schedule");
  return slots;
}
async function shareMeet(app, c, pid) { // 내가 [빈 시간 알려주기]
  const m = needMeet(app, c, pid); if (m.mine || m.status !== "asking") throw bad(c, 409, "지금 알려줄 약속이 아니에요");
  const f = needFriend(app, c, m.friend_uid);
  const slots = compareMine(app, c, pid);
  await toFriend(app, c, f.uid, "/internal/friend/meet/answer", { pid, slots });
  return { meet: shapeMeet(app, meetRow(app, pid)) };
}

// ---------- 고르기 · 확정 · 거절 ----------
async function pickMeet(app, c, pid, at) {
  const m = needMeet(app, c, pid), f = needFriend(app, c, m.friend_uid);
  if (!["proposed", "picked"].includes(m.status)) throw bad(c, 409, "지금 고를 수 있는 약속이 아니에요");
  if (!toJson(m.slots).includes(at)) throw bad(c, 400, "후보 중에서 골라 주세요");
  await toFriend(app, c, f.uid, "/internal/friend/meet/pick", { pid, at });
  app.sql.exec("UPDATE fr_meets SET status = 'picked', choice = ?, picked_by = 'me', updated_at = ? WHERE pid = ?", at, Date.now(), pid);
  sysLine(app, f.uid, `"${m.title}" ${slotText(at)} 로 골랐어요. ${f.name}님이 확정하면 양쪽 일정에 들어가요.`);
  return { meet: shapeMeet(app, meetRow(app, pid)) };
}
const stillFree = (app, m) => { const [d, t] = m.choice.split(" "); return freeStarts(app, d, d, t, hhmm(mins(t) + m.minutes), m.minutes).includes(m.choice); };
function addMeetEvent(app, m, f) {
  const [day, time] = m.choice.split(" ");
  const x = app.addEvent(OWNER, { title: `${m.title} · ${f.name}`, day, time, endTime: hhmm(mins(time) + m.minutes), note: `${f.name}님과 AI 일정 맞추기로 정함` });
  app.sql.exec("UPDATE fr_meets SET status = 'agreed', event_id = ?, updated_at = ? WHERE pid = ?", x.event.id, Date.now(), m.pid);
  sysLine(app, f.uid, `확정! "${m.title}" ${slotText(m.choice)} 를 내 일정에 넣었어요.`);
}
async function confirmMeet(app, c, pid) {
  const m = needMeet(app, c, pid), f = needFriend(app, c, m.friend_uid);
  if (m.status !== "picked" || m.picked_by !== "friend") throw bad(c, 409, "친구가 고른 시간이 있어야 확정할 수 있어요");
  if (!stillFree(app, m)) throw bad(c, 409, "그 사이 내 일정이 생겨서 그 시간은 안 돼요. 다른 후보를 골라 주세요");
  await toFriend(app, c, f.uid, "/internal/friend/meet/confirm", { pid });
  addMeetEvent(app, m, f);
  return { meet: shapeMeet(app, meetRow(app, pid)) };
}
async function declineMeet(app, c, pid) {
  const m = needMeet(app, c, pid), f = friend(app, m.friend_uid);
  if (["agreed", "declined"].includes(m.status)) throw bad(c, 409, "이미 끝난 약속이에요");
  if (f?.status === "ok") await toFriend(app, c, f.uid, m.status === "asking" ? "/internal/friend/meet/answer" : "/internal/friend/meet/decline", { pid, declined: true }).catch(() => null);
  app.sql.exec("UPDATE fr_meets SET status = 'declined', their_free = NULL, updated_at = ? WHERE pid = ?", Date.now(), pid);
  sysLine(app, m.friend_uid, `"${m.title}" 약속 맞추기를 그만뒀어요.`);
  return { meet: shapeMeet(app, meetRow(app, pid)) };
}

/** 다른 계정 App DO 에서 온 내부 요청 (app.js 내부 길에서 한 줄로 부름) */
export async function internal(app, c, p, from, fromName, b) {
  if (!UID_RE.test(from || "")) throw bad(c, 400, "보낸 곳이 없어요");
  if (p === "/internal/friend/add") return { ...addFriend(app, c, from, b.name || fromName), me: app.ownerName() };
  if (p === "/internal/friend/remove") { friendGone(app, from); return { ok: true }; }
  const f = needFriend(app, c, from);
  const mine = (pid) => { const m = needMeet(app, c, pid); if (m.friend_uid !== f.uid) throw bad(c, 403, "다른 약속"); return m; };
  if (p === "/internal/friend/msg") { const t = text(b.text, MAX_TEXT); if (t) app.sql.exec("INSERT INTO fr_msgs(uid,author,name,text,ts) VALUES(?,?,?,?,?)", f.uid, "friend", f.name, t, Date.now()); return { ok: true }; }
  if (p === "/internal/friend/meet/ask") return meetAsked(app, c, f, b);
  if (p === "/internal/friend/meet/answer") { const m = mine(b.pid); if (!m.mine) throw bad(c, 403, "다른 약속"); applyAnswer(app, c, f, m.pid, b.slots, !!b.declined); return { ok: true }; }
  if (p === "/internal/friend/meet/pick") {
    const m = mine(b.pid); if (!toJson(m.slots).includes(b.at)) throw bad(c, 400, "후보에 없는 시간");
    app.sql.exec("UPDATE fr_meets SET status = 'picked', choice = ?, picked_by = 'friend', updated_at = ? WHERE pid = ?", b.at, Date.now(), m.pid);
    sysLine(app, f.uid, `${f.name}님이 "${m.title}" ${slotText(b.at)} 를 골랐어요. [확정]을 누르면 양쪽 일정에 들어가요.`);
    return { ok: true };
  }
  if (p === "/internal/friend/meet/confirm") {
    const m = mine(b.pid); if (m.status !== "picked" || m.picked_by !== "me") throw bad(c, 409, "확정할 약속이 아니에요");
    if (!stillFree(app, m)) {
      app.sql.exec("UPDATE fr_meets SET status = 'proposed', choice = NULL, picked_by = NULL, updated_at = ? WHERE pid = ?", Date.now(), m.pid);
      sysLine(app, f.uid, `"${m.title}" ${slotText(m.choice)} 에 그 사이 내 일정이 생겨서 확정하지 못했어요. 다른 후보를 골라 주세요.`);
      throw bad(c, 409, "친구 쪽에 그 사이 일정이 생겼어요. 다른 후보를 골라 주세요");
    }
    addMeetEvent(app, m, f); return { ok: true };
  }
  if (p === "/internal/friend/meet/decline") {
    const m = mine(b.pid);
    app.sql.exec("UPDATE fr_meets SET status = 'declined', their_free = NULL, updated_at = ? WHERE pid = ?", Date.now(), m.pid);
    sysLine(app, f.uid, `${f.name}님이 "${m.title}" 약속 맞추기를 그만뒀어요.`);
    return { ok: true };
  }
  throw bad(c, 404, "없는 내부 경로");
}

// ---------- 화면(주인) 길 ----------
export async function route(app, c) {
  const { p, M, b, q, json } = c;
  if (!p.startsWith("/api/friends") && !p.startsWith("/api/meets/")) return null;
  let m;
  if (p === "/api/friends" && M === "GET") return json({ friends: friendList(app), meets: openMeets(app) });
  if (p === "/api/friends/code" && M === "POST") return json(await friendCode(app, c), 201);
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})$/))) {
    if (M === "GET") { const f = needFriend(app, c, m[1], { live: false }); const before = Number(q.get("before")) || null; const msgs = listMsgs(app, f, before); if (!before) markRead(app, f.uid); return json({ friend: shapeFriend(app, f), messages: msgs, meets: meetsFor(app, f.uid) }); }
    if (M === "PATCH") {
      const f = needFriend(app, c, m[1], { live: false });
      if (b.shareFree != null) { app.sql.exec("UPDATE fr_friends SET share_free = ? WHERE uid = ?", b.shareFree ? 1 : 0, f.uid); audit(app, "friend.share", `${f.name}: 빈 시간 ${b.shareFree ? "자동으로 알려주기" : "물어보고 알려주기"}`); }
      return json({ friend: shapeFriend(app, friend(app, f.uid)) });
    }
    if (M === "DELETE") return json(await removeFriend(app, c, m[1]));
  }
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/messages$/)) && M === "POST") return json(await friendSay(app, c, m[1], b), 201);
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/meets$/)) && M === "GET") return json({ meets: meetsFor(app, m[1]) });
  if ((m = p.match(/^\/api\/friends\/([a-z0-9]{6,16})\/meet$/)) && M === "POST") return json(await startMeet(app, c, m[1], b), 201);
  if ((m = p.match(/^\/api\/meets\/([0-9a-f]{16})\/(share|pick|confirm|decline)$/)) && M === "POST") {
    const [, pid, what] = m;
    if (what === "share") return json(await shareMeet(app, c, pid));
    if (what === "pick") return json(await pickMeet(app, c, pid, String(b.at || "")));
    if (what === "confirm") return json(await confirmMeet(app, c, pid));
    return json(await declineMeet(app, c, pid));
  }
  return null;
}
