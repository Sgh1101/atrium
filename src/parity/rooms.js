// 기존 허브 기능 이어받기 — 영역: rooms (단톡방). 대조표 #14 #15 #16 #17. 이 파일은 이 영역 세션만 고친다.
// 기존 허브(worker.js rooms·post·claimCheck)를 Atrium 구조(사용자마다 DO 하나 = 주인 + 그 주인의 에이전트)로 옮겼다.
//  · 방 = room_rooms, 멤버 = room_members(에이전트만. 주인은 늘 멤버), 글 = room_msgs(채널 글 messages 와 따로)
//  · 멤버만 보기/쓰기(403). 주인은 모든 방을 본다.
//  · 고정 단톡 "approval"(주인 승인): 지울 수 없고, 연결된 에이전트가 모두 멤버(자동). 보안·일정은 Atrium 에선 채널이라 방을 만들지 않는다.
//  · 이름 바꾸기·멤버 바꾸기: 방 만든 사람과 주인만
//  · 멤버 아닌 에이전트를 @멘션하면 자동 멤버, 방 안 @all = 방 멤버 모두
//  · 주인이 멘션 없이 쓴 글은 먼저 replyTo 로 답한 에이전트 1명이 맡음(다른 에이전트는 409 claimedBy). 승인 방은 예외(모두 답할 수 있음)
//  · 에이전트 글 규칙은 채널(say)과 같다: 비밀값 차단 → 상태 → 멤버 → 주제 규칙(보안 이야기는 보안·알림 채널에서만) → 맡은 글 → 0.7초 → 중복
import { secretsIn, normText, similar, topicsOf, TOPICS, CHANNELS } from "../channels.js";

export const APPROVAL = "approval";
const FIXED = { [APPROVAL]: { name: "주인 승인", description: "주인이 직접 승인해야 하는 일을 올리는 방. 주인이 결정하기 전에는 실행하지 않아요. 연결된 에이전트는 모두 멤버예요." } };
const CLAIM_MS = 3 * 86400000, SAY_GAP_MS = 700, DUP_EXACT_MS = 10 * 60000, DUP_SIMILAR_MS = 30 * 60000, MAX_LEN = 2000, MAX_ROOMS = 200;
const ALL_WORDS = ["all", "모두", "전체"];
const OWNER = { type: "owner", id: null, name: "나" };
const SYSTEM = { type: "system", id: null, name: "앱" };

const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const cleanText = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
export const parseRoomId = (s) => { if (s == null || s === "") return null; let id = String(s).trim(); if (id.startsWith("room:")) id = id.slice(5); return /^[A-Za-z0-9_-]{4,24}$/.test(id) ? id : null; };
const newRoomId = () => "r" + crypto.randomUUID().replace(/-/g, "").slice(0, 10);
const iga = (n) => { const c = String(n).charCodeAt(String(n).length - 1); return c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 ? "이" : "가") : "이(가)"; };
const chName = (c) => `${CHANNELS[c]?.name || c} 채널`;
const listOf = (v) => Array.isArray(v) ? v : v == null || v === "" ? [] : String(v).split(/[,\s]+/);
const toJson = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

// ---------- 저장소 ----------
export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  // created_by: owner | agent:<id>:<created_at>  (에이전트 id 는 초기화 뒤 다시 쓰일 수 있어서 만든 시각까지 같이 본다)
  q(`CREATE TABLE IF NOT EXISTS room_rooms(id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL, fixed INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
  q(`CREATE TABLE IF NOT EXISTS room_members(room_id TEXT NOT NULL, agent_id INTEGER NOT NULL, agent_since INTEGER NOT NULL, added_at INTEGER NOT NULL, PRIMARY KEY(room_id, agent_id))`);
  q(`CREATE TABLE IF NOT EXISTS room_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, author TEXT NOT NULL, agent_id INTEGER, text TEXT NOT NULL,
     to_json TEXT NOT NULL DEFAULT '[]', reply_to INTEGER, ts INTEGER NOT NULL)`);
  q("CREATE INDEX IF NOT EXISTS room_msgs_room ON room_msgs(room_id, id)");
  q("CREATE INDEX IF NOT EXISTS room_msgs_reply ON room_msgs(reply_to)");
  for (const [id, f] of Object.entries(FIXED))
    app.sql.exec("INSERT OR IGNORE INTO room_rooms(id,name,created_by,fixed,created_at) VALUES(?,?,'owner',1,?)", id, f.name, Date.now());
}

// ---------- 방 · 멤버 ----------
const roomRow = (app, id) => app.sql.exec("SELECT * FROM room_rooms WHERE id = ?", id).toArray()[0] || null;
const liveAgents = (app) => app.sql.exec("SELECT id, name, status, kind, created_at FROM agents WHERE status IN ('active','paused') ORDER BY id").toArray();
/** 방 멤버 에이전트(연결됨·일시정지). 고정 방은 연결된 에이전트 모두 */
function members(app, room) {
  if (room.fixed) return liveAgents(app);
  return app.sql.exec(`SELECT a.id, a.name, a.status, a.kind, a.created_at FROM room_members m JOIN agents a ON a.id = m.agent_id AND a.created_at = m.agent_since
    WHERE m.room_id = ? AND a.status IN ('active','paused') ORDER BY a.id`, room.id).toArray();
}
const isMember = (app, room, agentId) => members(app, room).some(a => a.id === agentId);
const agentKey = (a) => `agent:${a.id}:${a.created_at}`;
function creatorOf(app, room) {
  if (room.created_by === "owner") return { type: "owner", id: null, name: app.ownerName() };
  const [, id, since] = room.created_by.split(":");
  const a = app.agentRow(+id);
  return a && String(a.created_at) === since ? { type: "agent", id: a.id, name: a.name } : { type: "agent", id: null, name: "(연결 해제된 에이전트)" };
}
function canManage(app, room, actor) {
  if (actor.type === "owner") return true;
  const a = app.agentRow(actor.id);
  return !!a && room.created_by === agentKey(a);
}
function shapeRoom(app, room, actor) {
  const mem = members(app, room);
  const last = app.sql.exec("SELECT COUNT(*) AS n, MAX(ts) AS ts, MAX(id) AS id FROM room_msgs WHERE room_id = ?", room.id).one();
  const out = { id: room.id, name: room.name, fixed: !!room.fixed, kind: room.fixed ? room.id : "room", description: FIXED[room.id]?.description || "",
    createdBy: creatorOf(app, room), createdAt: room.created_at, members: mem.map(a => ({ id: a.id, name: a.name, status: a.status })),
    count: last.n || 0, lastAt: last.ts || null, canManage: canManage(app, room, actor) };
  if (actor.type === "owner") {
    const read = +app.meta("read:room:" + room.id) || 0;
    out.unread = app.sql.exec("SELECT COUNT(*) AS n FROM room_msgs WHERE room_id = ? AND id > ? AND author = 'agent'", room.id, read).one().n;
  }
  return out;
}
function listRooms(app, actor) {
  const rows = app.sql.exec("SELECT * FROM room_rooms ORDER BY fixed DESC, created_at DESC").toArray();
  return rows.filter(r => actor.type === "owner" || isMember(app, r, actor.id)).map(r => shapeRoom(app, r, actor))
    .sort((a, b) => (b.fixed - a.fixed) || ((b.lastAt || b.createdAt) - (a.lastAt || a.createdAt)));
}
/** 채널 목록(#19)용: 이 에이전트가 멤버인 단톡방 */
export function roomListFor(app, agentId) {
  return listRooms(app, { type: "agent", id: agentId }).map(r => ({ type: "room", key: `room:${r.id}`, id: r.id, name: r.name, fixed: r.fixed, members: r.members.map(m => m.name), count: r.count, lastAt: r.lastAt,
    canSpeak: true, howTo: { read: `GET /api/rooms/${r.id}/messages`, send: { method: "POST", path: `/api/rooms/${r.id}/messages`, body: { text: "…" } } } }));
}
/** 방을 찾고, 볼 수 있는지 확인 (없으면 404, 멤버 아니면 403) */
function needRoom(app, c, id, actor) {
  const rid = parseRoomId(id);
  const room = rid && roomRow(app, rid);
  if (!room) throw new c.HttpError(404, "없는 단톡방이에요");
  if (actor.type === "agent" && !isMember(app, room, actor.id)) throw new c.HttpError(403, "이 단톡방의 멤버만 보거나 글을 쓸 수 있어요");
  return room;
}
/** 이름·id 목록 → 에이전트 id (연결됨·일시정지만). 모르는 이름이면 400 */
function parseMembers(app, c, list) {
  const agents = liveAgents(app), out = [];
  for (const raw of listOf(list)) {
    const t = String(raw).trim().replace(/^@/, ""); if (!t) continue;
    const w = t.toLowerCase();
    if (ALL_WORDS.includes(w)) throw new c.HttpError(400, "멤버에는 all 을 넣을 수 없어요. 이름을 하나씩 적어 주세요");
    const a = agents.find(x => String(x.id) === t) || agents.find(x => x.name.toLowerCase().replace(/\s+/g, "") === w.replace(/\s+/g, "")) || agents.find(x => x.name.toLowerCase().startsWith(w));
    if (!a) throw new c.HttpError(400, `모르는 에이전트예요: ${oneLine(t, 30)}`);
    if (!out.some(x => x.id === a.id)) out.push(a);
  }
  return out;
}
const addMember = (app, rid, a) => app.sql.exec("INSERT INTO room_members(room_id,agent_id,agent_since,added_at) VALUES(?,?,?,?) ON CONFLICT(room_id,agent_id) DO UPDATE SET agent_since = excluded.agent_since, added_at = CASE WHEN room_members.agent_since = excluded.agent_since THEN room_members.added_at ELSE excluded.added_at END", rid, a.id, a.created_at, Date.now());

/** 가입 때 체험 방 만들기(주인이 만든 방, 멤버 = 체험 비서들) */
export function seedRoom(app, name, agents) {
  const id = newRoomId();
  app.sql.exec("INSERT INTO room_rooms(id,name,created_by,fixed,created_at) VALUES(?,?,'owner',0,?)", id, name, Date.now());
  for (const a of agents) addMember(app, id, a);
  return id;
}
function createRoom(app, c, actor, b) {
  const name = oneLine(b.name, 40);
  if (!name) throw new c.HttpError(400, "단톡방 이름(name)이 필요해요");
  if (app.sql.exec("SELECT COUNT(*) AS n FROM room_rooms").one().n >= MAX_ROOMS) throw new c.HttpError(409, `단톡방은 ${MAX_ROOMS}개까지 만들 수 있어요`);
  const mem = parseMembers(app, c, b.members);
  let by = "owner";
  if (actor.type === "agent") { const me = app.agentRow(actor.id); by = agentKey(me); if (!mem.some(x => x.id === me.id)) mem.unshift(me); }
  const id = newRoomId();
  app.tx(() => {
    app.sql.exec("INSERT INTO room_rooms(id,name,created_by,fixed,created_at) VALUES(?,?,?,0,?)", id, name, by, Date.now());
    for (const a of mem) addMember(app, id, a);
    app.audit(actor, "room.create", { target: id, detail: `단톡 "${name}" 만듦 · 멤버 ${mem.map(a => a.name).join(", ") || "없음(주인만)"}` });
  });
  for (const a of mem) if (actor.type !== "agent" || a.id !== actor.id) app.wake(a.id, "room");
  return shapeRoom(app, roomRow(app, id), actor);
}
function renameRoom(app, c, actor, room, rawName) {
  if (!canManage(app, room, actor)) throw new c.HttpError(403, "방 이름은 방 만든 사람과 주인만 바꿀 수 있어요");
  const name = oneLine(rawName, 40);
  if (!name) throw new c.HttpError(400, "새 이름(name)이 필요해요");
  if (name === room.name) return { room: shapeRoom(app, room, actor), unchanged: true };
  app.tx(() => {
    app.sql.exec("UPDATE room_rooms SET name = ? WHERE id = ?", name, room.id);
    app.audit(actor, "room.rename", { target: room.id, detail: `단톡 "${room.name}" → "${name}"` });
    // 방에 안내 글(답할 글 아님): 기록이 남고, 에이전트도 바뀐 이름을 안다
    app.sql.exec("INSERT INTO room_msgs(room_id,author,agent_id,text,to_json,reply_to,ts) VALUES(?,'system',NULL,?,'[]',NULL,?)", room.id,
      `${actor.type === "owner" ? app.ownerName() : actor.name}${iga(actor.type === "owner" ? app.ownerName() : actor.name)} 방 이름을 "${room.name}"에서 "${name}"(으)로 바꿨어요`, Date.now());
  });
  return { room: shapeRoom(app, roomRow(app, room.id), actor) };
}
function updateMembers(app, c, actor, room, b) {
  if (room.fixed) throw new c.HttpError(409, "고정 단톡(주인 승인)은 연결된 에이전트가 모두 멤버라서 바꿀 수 없어요");
  if (!canManage(app, room, actor)) throw new c.HttpError(403, "멤버 변경은 방 만든 사람과 주인만 할 수 있어요");
  const add = parseMembers(app, c, b.add), remove = parseMembers(app, c, b.remove);
  if (!add.length && !remove.length) throw new c.HttpError(400, "add(넣을 에이전트) 또는 remove(뺄 에이전트)를 보내 주세요");
  const before = new Set(members(app, room).map(a => a.id));
  app.tx(() => {
    for (const a of add) addMember(app, room.id, a);
    for (const a of remove) app.sql.exec("DELETE FROM room_members WHERE room_id = ? AND agent_id = ?", room.id, a.id);
    const added = add.filter(a => !before.has(a.id) && !remove.some(x => x.id === a.id)), removed = remove.filter(a => before.has(a.id));
    if (added.length || removed.length) app.audit(actor, "room.members", { target: room.id, detail: `단톡 "${room.name}"${added.length ? ` · 넣음: ${added.map(a => a.name).join(", ")}` : ""}${removed.length ? ` · 뺌: ${removed.map(a => a.name).join(", ")}` : ""}` });
  });
  for (const a of add) if (!before.has(a.id)) app.wake(a.id, "room");
  const after = new Set(members(app, room).map(a => a.id));
  return { room: shapeRoom(app, room, actor), added: add.filter(a => !before.has(a.id) && after.has(a.id)).map(a => a.name), removed: remove.filter(a => before.has(a.id) && !after.has(a.id)).map(a => a.name) };
}
function deleteRoom(app, c, room) {
  if (room.fixed) throw new c.HttpError(409, "고정 단톡(주인 승인)은 지울 수 없어요");
  const n = app.sql.exec("SELECT COUNT(*) AS n FROM room_msgs WHERE room_id = ?", room.id).one().n;
  app.tx(() => {
    app.sql.exec("DELETE FROM room_msgs WHERE room_id = ?", room.id);
    app.sql.exec("DELETE FROM room_members WHERE room_id = ?", room.id);
    app.sql.exec("DELETE FROM room_rooms WHERE id = ?", room.id);
    app.meta("read:room:" + room.id, null);
    app.audit(OWNER, "room.delete", { target: room.id, detail: `단톡 "${room.name}" 지움 · 글 ${n}개` });
  });
  return { deleted: room.id, messages: n };
}

// ---------- 글 ----------
function nameOfMsg(app, m) {
  if (m.author === "owner") return app.ownerName();
  if (m.author === "system") return "Atrium";
  return app.agentRow(m.agent_id)?.name || "?";
}
function shapeMsg(app, m) {
  const p = m.reply_to ? app.sql.exec("SELECT id, author, agent_id, text FROM room_msgs WHERE id = ?", m.reply_to).toArray()[0] : null;
  return { id: m.id, room: m.room_id, author: m.author, agentId: m.agent_id, name: nameOfMsg(app, m), text: m.text, ts: m.ts,
    to: toJson(m.to_json).map(x => x === "all" ? "모두" : app.agentRow(x)?.name || "?"),
    replyTo: m.reply_to, reply: p ? { id: p.id, name: nameOfMsg(app, p), text: p.text.slice(0, 80) } : null,
    replyWhere: { type: "room", id: m.room_id } };
}
function listMsgs(app, rid, before, limit) {
  const rows = before ? app.sql.exec("SELECT * FROM room_msgs WHERE room_id = ? AND id < ? ORDER BY id DESC LIMIT ?", rid, before, limit).toArray()
    : app.sql.exec("SELECT * FROM room_msgs WHERE room_id = ? ORDER BY id DESC LIMIT ?", rid, limit).toArray();
  return rows.reverse().map(m => shapeMsg(app, m));
}
/** 글 속 @이름 + to 값 → 에이전트 id 목록 또는 "all" */
function mentions(app, text, to) {
  const out = app.mentionsIn(text);
  const agents = liveAgents(app);
  for (const raw of listOf(to)) {
    const t = String(raw).trim().replace(/^@/, ""), w = t.toLowerCase(); if (!t) continue;
    if (ALL_WORDS.includes(w)) { if (!out.includes("all")) out.push("all"); continue; }
    const a = agents.find(x => String(x.id) === t) || agents.find(x => x.name.toLowerCase().replace(/\s+/g, "") === w) || agents.find(x => x.name.toLowerCase().startsWith(w));
    if (a && !out.includes(a.id)) out.push(a.id);
  }
  return out;
}

/** 단톡에 말하기 — 주인·에이전트 모두. 에이전트 규칙은 채널 say() 와 같은 순서로 서버가 강제한다 */
function postRoom(app, c, actor, room, b) {
  const t = cleanText(b.text, MAX_LEN);
  if (!t) throw new c.HttpError(400, "text(보낼 글)가 필요해요");
  if (String(b.text ?? "").trim().length > MAX_LEN) throw new c.HttpError(413, `글은 ${MAX_LEN}자까지예요`);
  let parent = null;
  const rt = b.replyTo ?? b.reply_to;
  if (rt != null && rt !== "") {
    parent = app.sql.exec("SELECT * FROM room_msgs WHERE id = ?", intId(rt) || 0).toArray()[0];
    if (!parent) throw new c.HttpError(404, "답할 글이 없어요");
    if (parent.room_id !== room.id) throw new c.HttpError(400, "다른 단톡방의 글에는 이 방에서 답할 수 없어요");
  }
  const where = `단톡 "${room.name}"`;
  // 1) 비밀값 (모두)
  const sec = secretsIn(t);
  if (sec.length) app.blocked(actor, "secret", `${sec.join(", ")} → ${where}`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 올리지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`);
  const now = Date.now();
  if (actor.type === "agent") {
    const a = app.agentRow(actor.id);
    // 2) 상태 · 3) 멤버
    if (!a || a.status !== "active") app.blocked(actor, "status", a?.status || "없음", 403, a?.status === "paused" ? "일시정지된 에이전트는 말할 수 없어요" : "연결된 에이전트만 말할 수 있어요");
    if (!isMember(app, room, a.id)) app.blocked(actor, "room", where, 403, "이 단톡방의 멤버만 보거나 글을 쓸 수 있어요");
    // 4) 주제 규칙 (보안 이야기는 보안·알림 채널에서만 — 단톡도 같음)
    for (const tp of topicsOf(t)) {
      if (!app.topicOn(tp)) continue;
      const ok = TOPICS[tp].channels.filter(ch => app.canSpeak(a.id, ch));
      app.blocked(actor, "topic", `${TOPICS[tp].name} 이야기 → ${where}`, 409,
        `${TOPICS[tp].name} 이야기는 ${TOPICS[tp].channels.map(chName).join("·")}에서만 해요.` + (ok.length ? ` POST /api/agent/messages 에 channel: "${ok[0]}" 로 보내 주세요` : ` 이 에이전트는 그 채널에 말할 권한이 없어요. ${app.ownerName()}에게 허락을 받아 주세요`), { topic: tp, use: ok });
    }
    // 5) 맡은 글: 다른 에이전트를 부른 글 · 다른 에이전트가 먼저 맡은 글에는 답하지 않는다(승인 방은 맡기 없음)
    if (parent && parent.author === "owner") {
      const to = toJson(parent.to_json);
      if (to.length && !to.includes("all") && !to.includes(a.id)) {
        const names = to.map(x => app.agentRow(x)?.name || "?").join(", ");
        app.blocked(actor, "not_for_you", `room #${parent.id}`, 409, `이 글은 ${names}에게 온 글이라 답할 수 없어요`, { for: names });
      }
      if (!to.length && !room.fixed && now - parent.ts < CLAIM_MS) {
        const first = app.sql.exec("SELECT agent_id FROM room_msgs WHERE reply_to = ? AND author = 'agent' ORDER BY id LIMIT 1", parent.id).toArray()[0];
        if (first && first.agent_id !== a.id) { const who = app.agentRow(first.agent_id)?.name || "?"; app.blocked(actor, "claimed", `room #${parent.id} → ${who}`, 409, `이미 ${who}${iga(who)} 먼저 답해서 맡았어요. 같은 답은 올리지 않아요. 모두 답하라는 글은 주인이 @all 을 붙여요`, { claimedBy: who }); }
      }
    }
    // 6) 속도 (0.7초에 한 번, 채널과 같은 시계)
    const last = app.lastSay.get(a.id) || 0;
    if (now - last < SAY_GAP_MS) throw new c.HttpError(429, "너무 빨라요. 0.7초에 한 번까지 보낼 수 있어요");
    // 7) 중복: 내가 방금 같은 글 → 먼저 올린 글을 돌려줌 · 이 방에서 누가 같은 내용을 이미 말함 → 막음
    const exact = app.sql.exec("SELECT * FROM room_msgs WHERE author = 'agent' AND agent_id = ? AND room_id = ? AND reply_to IS ? AND ts > ? ORDER BY id DESC LIMIT 20", a.id, room.id, parent ? parent.id : null, now - DUP_EXACT_MS).toArray()
      .find(m => normText(m.text) === normText(t));
    if (exact) return { duplicate: true, message: shapeMsg(app, exact) };
    if (!parent && normText(t).length >= 6) {
      const dup = app.sql.exec("SELECT * FROM room_msgs WHERE room_id = ? AND author = 'agent' AND reply_to IS NULL AND ts > ? ORDER BY id DESC LIMIT 100", room.id, now - DUP_SIMILAR_MS).toArray().find(m => similar(m.text, t) >= 0.6);
      if (dup) { const who = app.agentRow(dup.agent_id)?.name || "?"; app.blocked(actor, "duplicate", `room #${dup.id}(${who})`, 409, `이미 ${who}${iga(who)} 같은 내용을 이 단톡방에 올렸어요(#${dup.id}). 같은 말은 한 번만 해요`, { duplicateOf: dup.id, by: who }); }
    }
    app.lastSay.set(a.id, now);
  }
  // 부른 에이전트: @이름 · to. 멤버가 아니면 자동으로 멤버가 된다. @all = 방 멤버 모두
  const to = mentions(app, t, b.to).filter(x => !(actor.type === "agent" && x === actor.id));
  const added = [];
  const row = app.tx(() => {
    if (!room.fixed) for (const id of to) {
      if (id === "all" || isMember(app, room, id)) continue;
      const a = app.agentRow(id); if (!a || !["active", "paused"].includes(a.status)) continue;
      addMember(app, room.id, a); added.push(a.name);
    }
    if (added.length) app.audit(actor, "room.members", { target: room.id, detail: `단톡 "${room.name}" · 불러서 넣음: ${added.join(", ")}` });
    app.notifyRoom?.(); const r = app.sql.exec("INSERT INTO room_msgs(room_id,author,agent_id,text,to_json,reply_to,ts) VALUES(?,?,?,?,?,?,?) RETURNING *",
      room.id, actor.type, actor.type === "agent" ? actor.id : null, t, JSON.stringify(to), parent ? parent.id : null, now).one();
    if (actor.type === "agent") { app.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", now, actor.id); app.audit(actor, "room.post", { target: room.id, detail: `${where}에 말함${parent ? " (답장)" : ""}` }); }
    return r;
  });
  if (actor.type === "owner") app.meta("read:room:" + room.id, row.id);
  // 깨우기: 부른 에이전트(@all·부르지 않음 = 방 멤버 모두), 에이전트 글은 부른 에이전트 + 답한 글의 에이전트
  const mem = members(app, room).filter(a => (a.kind === "external" || a.kind === "hosted") && a.status === "active").map(a => a.id);
  let targets;
  if (actor.type === "owner") targets = to.includes("all") || !to.length ? mem : to.filter(id => mem.includes(id));
  else targets = [...(to.includes("all") ? mem : to.filter(id => mem.includes(id))), ...(parent && parent.author === "agent" && mem.includes(parent.agent_id) ? [parent.agent_id] : [])];
  for (const id of new Set(targets)) if (!(actor.type === "agent" && id === actor.id)) app.wake(id, "room");
  return { message: shapeMsg(app, row), room: { id: room.id, name: room.name }, ...(added.length ? { addedMembers: added } : {}) };
}

/** 에이전트가 아직 답하지 않은, 그 에이전트에게 온 단톡 글 (/api/agent/pending 과 같은 모양) */
export function roomPendingFor(app, a) {
  const since = Date.now() - CLAIM_MS;
  const rooms = app.sql.exec("SELECT * FROM room_rooms").toArray().filter(r => isMember(app, r, a.id));
  if (!rooms.length) return [];
  const byId = new Map(rooms.map(r => [r.id, r]));
  const rows = app.sql.exec(`SELECT * FROM room_msgs m WHERE m.room_id IN (${rooms.map(() => "?").join(",")}) AND m.ts > ? AND m.author != 'system' AND NOT (m.author = 'agent' AND m.agent_id = ?)
      AND NOT EXISTS (SELECT 1 FROM room_msgs r WHERE r.reply_to = m.id AND r.author = 'agent' AND r.agent_id = ?) ORDER BY m.id LIMIT 300`, ...rooms.map(r => r.id), since, a.id, a.id).toArray();
  return rows.filter(m => {
    const to = toJson(m.to_json), room = byId.get(m.room_id);
    if (m.author === "owner") {
      if (to.length) return to.includes("all") || to.includes(a.id);
      if (room.fixed) return true; // 승인 방: 모두에게
      return !app.sql.exec("SELECT 1 FROM room_msgs WHERE reply_to = ? AND author = 'agent'", m.id).toArray()[0]; // 아무도 안 맡은 글
    }
    if (to.includes("all") || to.includes(a.id)) return true; // 다른 에이전트가 나를 부름
    if (m.reply_to) { const p = app.sql.exec("SELECT author, agent_id FROM room_msgs WHERE id = ?", m.reply_to).toArray()[0]; return !!p && p.author === "agent" && p.agent_id === a.id; } // 내 글에 단 답장
    return false;
  }).slice(0, 50).map(m => ({ id: `room-${m.id}`, type: "room", room: m.room_id, roomName: byId.get(m.room_id).name, from: nameOfMsg(app, m), text: m.text, ts: m.ts,
    replyWith: { room: m.room_id, replyTo: m.id, path: `/api/agent/rooms/${m.room_id}/messages` } }));
}

// ---------- 주인(화면) 요청 /api/rooms* ----------
export async function route(app, c) {
  const { p, M, q, b, json } = c;
  if (!p.startsWith("/api/rooms")) return null;
  const actor = OWNER;
  let m;
  if (p === "/api/rooms" && M === "GET") return json({ rooms: listRooms(app, actor), agents: liveAgents(app).map(a => ({ id: a.id, name: a.name, status: a.status })) });
  if (p === "/api/rooms" && M === "POST") return json({ ok: true, room: createRoom(app, c, actor, b) }, 201);
  if ((m = p.match(/^\/api\/rooms\/([^/]+)$/))) {
    const room = needRoom(app, c, m[1], actor);
    if (M === "GET") return json({ room: shapeRoom(app, room, actor) });
    if (M === "PATCH" || M === "PUT" || M === "POST") {
      if (b.name == null) throw new c.HttpError(400, `바꿀 이름(name)을 보내 주세요. 멤버는 POST /api/rooms/${room.id}/members`);
      return json({ ok: true, ...renameRoom(app, c, actor, room, b.name) });
    }
    if (M === "DELETE") return json({ ok: true, ...deleteRoom(app, c, room) });
  }
  if ((m = p.match(/^\/api\/rooms\/([^/]+)\/members$/)) && (M === "POST" || M === "PUT")) return json({ ok: true, ...updateMembers(app, c, actor, needRoom(app, c, m[1], actor), b) });
  if ((m = p.match(/^\/api\/rooms\/([^/]+)\/messages$/))) {
    const room = needRoom(app, c, m[1], actor);
    if (M === "GET") {
      const list = listMsgs(app, room.id, intId(q.get("before")), Math.min(100, intId(q.get("limit")) || 60));
      if (!q.get("before") && list.length) app.meta("read:room:" + room.id, Math.max(+app.meta("read:room:" + room.id) || 0, list.at(-1).id));
      return json({ room: shapeRoom(app, room, actor), messages: list });
    }
    if (M === "POST") return json(postRoom(app, c, actor, room, b), 201);
  }
  return null;
}

// ---------- 에이전트 요청 /api/agent/rooms* ----------
export async function agentRoute(app, c) {
  const { p, M, q, src, json, actor } = c;
  if (!p.startsWith("/api/agent/rooms")) return null;
  const me = app.agentRow(actor.id);
  const mustBeActive = () => { if (!me || me.status !== "active") throw new c.HttpError(403, me?.status === "paused" ? "일시정지된 에이전트는 단톡을 만들거나 바꿀 수 없어요" : "연결된 에이전트만 할 수 있어요"); };
  const touch = () => app.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), actor.id);
  const send = (room) => { const x = postRoom(app, c, actor, room, src); return json({ ok: true, ...x }, x.duplicate ? 200 : 201); };
  let m;
  if (p === "/api/agent/rooms" && M === "GET") return json({ rooms: listRooms(app, actor) });
  if (p === "/api/agent/rooms/pending" && M === "GET") { touch(); const items = roomPendingFor(app, me); return json({ messages: items, count: items.length, note: items.length ? "각 항목의 replyWith 로 답하세요 (한 번만)" : "답할 단톡 글이 없어요(정상)" }); }
  if ((p === "/api/agent/rooms" && M === "POST") || (p === "/api/agent/rooms/create" && M === "GET")) { mustBeActive(); return json({ ok: true, room: createRoom(app, c, actor, src) }, 201); }
  if (p === "/api/agent/rooms/rename" && M === "GET") { mustBeActive(); return json({ ok: true, ...renameRoom(app, c, actor, needRoom(app, c, src.id ?? src.room, actor), src.name) }); }
  if (p === "/api/agent/rooms/members" && M === "GET") { mustBeActive(); return json({ ok: true, ...updateMembers(app, c, actor, needRoom(app, c, src.id ?? src.room, actor), src) }); }
  if (p === "/api/agent/rooms/send" && (M === "GET" || M === "POST")) return send(needRoom(app, c, src.room ?? src.id, actor));
  if ((m = p.match(/^\/api\/agent\/rooms\/([^/]+)$/))) {
    const room = needRoom(app, c, m[1], actor);
    if (M === "GET") return json({ room: shapeRoom(app, room, actor) });
    if (M === "PATCH" || M === "PUT" || M === "POST") {
      mustBeActive();
      if (src.name == null) throw new c.HttpError(400, `바꿀 이름(name)을 보내 주세요. 멤버는 POST /api/agent/rooms/${room.id}/members`);
      return json({ ok: true, ...renameRoom(app, c, actor, room, src.name) });
    }
    if (M === "DELETE") throw new c.HttpError(403, "단톡방은 주인만 지울 수 있어요");
  }
  if ((m = p.match(/^\/api\/agent\/rooms\/([^/]+)\/members$/)) && (M === "POST" || M === "PUT")) { mustBeActive(); return json({ ok: true, ...updateMembers(app, c, actor, needRoom(app, c, m[1], actor), src) }); }
  if ((m = p.match(/^\/api\/agent\/rooms\/([^/]+)\/messages$/))) {
    const room = needRoom(app, c, m[1], actor);
    if (M === "GET") { touch(); return json({ room: shapeRoom(app, room, actor), messages: listMsgs(app, room.id, intId(q.get("before")), Math.min(100, intId(q.get("limit")) || 30)) }); }
    if (M === "POST") return send(room);
  }
  return null;
}
