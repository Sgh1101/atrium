// 기존 허브 기능 이어받기 — 영역: dm (이 파일은 이 영역 세션만 고친다)
// 대조표 #4 답하는 위치(replyWhere) · #5 한글 별칭 멘션 · #9 글 하나 보기 · #10 전체 이전 글 · #11 글 지우기·채널 비우기 · #12 개인톡 · #13 주인은 모든 개인톡을 봄
//
// 결정
//  · 개인톡은 별도 표 dm_msgs 에 둔다. 기존 messages 표는 say()·listMessages·pendingFor 가 channel 을 validChannel(채널 5개)로만 다뤄서
//    "dm:…" 값을 넣으면 그 규칙들이 깨진다. 기존 표 구조는 건드리지 않는다.
//  · 대화 상대 열쇠: 주인 "owner", 에이전트 "a<id>". 대화 열쇠(pair)는 두 열쇠를 정렬해 쉼표로 이은 것 (예 "a3,owner", "a2,a5").
//  · 개인톡 글 번호는 채널 글과 따로 센다. 밖으로는 숫자 id 와 함께 ref "dm-<id>" 를 준다(GET /api/messages/dm-<id>).
//  · 주인 ↔ 에이전트, 에이전트 ↔ 에이전트(같은 주인의 연결된 에이전트끼리). 주인은 모든 개인톡을 본다. 에이전트는 자기가 낀 개인톡만.
//  · 에이전트의 개인톡도 say() 와 같은 규칙: 비밀값 차단(기록 남김) · 연결(active)된 에이전트만 · 0.7초(app.lastSay 공유) · 10분 안 같은 글은 먼저 올린 글을 돌려줌.
//    주제 규칙(보안 이야기는 보안 채널)은 개인톡에는 걸지 않는다 — 주인에게 보안 이야기를 1:1 로 하는 길은 막지 않는다.
import { secretsIn, normText, similar, validChannel, CHANNELS } from "../channels.js";

const OWNER = { type: "owner", id: null, name: "나" };
const MAX_TEXT = 2000, DUP_MS = 10 * 60000, SAY_GAP_MS = 700, PENDING_DAYS = 3;
const CLEAR_WORD = "비우기";
// 기존 허브 봇의 한글 별칭 (legacy:<key> 로 가져온 에이전트에 자동으로 붙음)
const LEGACY_ALIASES = { grokbot: ["그록봇", "그록", "grok", "grokbot"], cheese: ["치즈", "피클", "pickle", "cheese"], vooy: ["보이", "vooy"], keyring: ["키링", "keyringai", "keyring"], cue: ["큐", "cue"] };
const OWNER_WORDS = ["owner", "나", "주인", "사용자", "me"];
const ALL_WORDS = ["all", "모두", "전체"];

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/^@/, "").replace(/\s+/g, "");
const iga = (n) => { const c = String(n).charCodeAt(String(n).length - 1); return c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 ? "이" : "가") : "이(가)"; };
const pairOf = (x, y) => [x, y].sort().join(",");
const keyOfAgent = (id) => "a" + id;
const agentIdOf = (k) => (/^a(\d+)$/.exec(k) || [])[1] ? +k.slice(1) : null;

export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  q(`CREATE TABLE IF NOT EXISTS dm_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, pair TEXT NOT NULL, author TEXT NOT NULL, agent_id INTEGER, to_key TEXT NOT NULL,
     text TEXT NOT NULL, reply_to INTEGER, ts INTEGER NOT NULL)`);
  q("CREATE INDEX IF NOT EXISTS dm_msgs_pair ON dm_msgs(pair, id)");
  q("CREATE INDEX IF NOT EXISTS dm_msgs_ts ON dm_msgs(ts)");
  q("CREATE TABLE IF NOT EXISTS dm_alias(agent_id INTEGER NOT NULL, alias TEXT NOT NULL, PRIMARY KEY(agent_id, alias))");
  q("CREATE TABLE IF NOT EXISTS dm_read(pair TEXT PRIMARY KEY, last_id INTEGER NOT NULL)"); // 주인이 어디까지 읽었는지
}

/** 데이터 초기화(resetData)는 dm_ 표를 모르고 에이전트 번호를 1부터 다시 센다. 번호가 줄어든 걸 보면
 *  옛 개인톡이 새 에이전트에게 붙지 않게 dm_ 표를 비운다(app.js 에 dmReset 한 줄이 들어가기 전까지의 안전장치). */
export function dmReset(app) { for (const t of ["dm_msgs", "dm_alias", "dm_read"]) app.sql.exec(`DELETE FROM ${t}`); }
function sweep(app) {
  const seq = app.sql.exec("SELECT seq FROM sqlite_sequence WHERE name = 'agents'").toArray()[0]?.seq || 0;
  const first = app.sql.exec("SELECT MIN(created_at) AS t FROM agents").one().t || 0; // 에이전트 줄은 지우지 않으므로 초기화 때만 커진다
  const [sSeq, sFirst] = String(app.meta("dm:agentseq") || "0:0").split(":").map(Number);
  if (seq < sSeq || (sFirst && first > sFirst) || (sFirst && !first)) dmReset(app);
  if (seq !== sSeq || first !== sFirst) app.meta("dm:agentseq", `${seq}:${first}`);
}

// ---------- 이름 찾기 (한글 별칭 멘션) ----------
/** 에이전트 id → 별칭 목록 (주인이 붙인 것 + 기존 허브 봇 기본 별칭) */
export function aliasesOf(app, id) {
  const own = app.sql.exec("SELECT alias FROM dm_alias WHERE agent_id = ? ORDER BY alias", id).toArray().map(r => r.alias);
  const legacy = app.sql.exec("SELECT k FROM meta WHERE k LIKE 'legacy:%' AND v = ?", String(id)).toArray().flatMap(r => LEGACY_ALIASES[r.k.slice(7)] || [r.k.slice(7)]);
  return [...new Set([...own, ...legacy])];
}
function exactAgent(app, agents, w) {
  const exact = agents.find(a => norm(a.name) === w); if (exact) return exact.id;
  const alias = agents.find(a => aliasesOf(app, a.id).some(x => norm(x) === w)); return alias ? alias.id : null;
}
/** "@그록봇" · "그록" · "3" · "Cue" · "주인" → "owner" | "all" | 에이전트 id(숫자) | null. 끊긴(disconnected·pending) 에이전트는 못 찾음 */
export function resolveName(app, name, { allowAll = true, allowOwner = true } = {}) {
  const raw = String(name ?? "").trim().replace(/^@/, ""); const w = norm(raw);
  if (!w) return null;
  if (ALL_WORDS.includes(w)) return allowAll ? "all" : null;
  const agents = app.sql.exec("SELECT id, name FROM agents WHERE status IN ('active','paused') ORDER BY id").toArray();
  if (/^\d+$/.test(w)) return agents.find(a => a.id === +w)?.id ?? null;
  if (/^a\d+$/.test(w)) return agents.find(a => a.id === +w.slice(1))?.id ?? null;
  if (allowOwner && (OWNER_WORDS.includes(w) || w === norm(app.ownerName()))) return "owner";
  const ex = exactAgent(app, agents, w); if (ex != null) return ex;
  const pre = agents.filter(a => norm(a.name).startsWith(w)); if (w.length >= 2 && pre.length === 1) return pre[0].id;
  return null;
}
/** 글 속 @멘션들 → [에이전트 id | "all"] (app.js mentionsIn 대신 쓸 수 있게) */
export function mentionsIn(app, t) {
  const out = [];
  for (const m of String(t).matchAll(/@([\p{L}\p{N}_.-]+)/gu)) { const k = resolveName(app, m[1], { allowOwner: false }); if (k != null && !out.includes(k)) out.push(k); }
  return out;
}

// ---------- 모양 ----------
const partyName = (app, k) => k === "owner" ? app.ownerName() : app.agentRow(agentIdOf(k))?.name || "?";
const partiesOf = (pair) => String(pair).split(",");
function otherOf(pair, me) { const ps = partiesOf(pair); return ps.includes(me) ? (ps.find(x => x !== me) || me) : (ps.find(x => x !== "owner") || ps[0]); }
function whereDm(app, pair, viewer) { const o = otherOf(pair, viewer); return { type: "dm", id: o === "owner" ? "owner" : agentIdOf(o), name: partyName(app, o) }; }
function shapeDm(app, m, viewer = "owner") {
  const p = m.reply_to ? app.sql.exec("SELECT id, author, agent_id, text FROM dm_msgs WHERE id = ? AND pair = ?", m.reply_to, m.pair).toArray()[0] : null;
  const from = m.author === "owner" ? "owner" : keyOfAgent(m.agent_id);
  return { id: m.id, ref: `dm-${m.id}`, type: "dm", dm: true, channel: `dm:${m.pair}`, author: m.author, agentId: m.agent_id, name: partyName(app, from),
    to: [partyName(app, m.to_key)], toKey: m.to_key === "owner" ? "owner" : agentIdOf(m.to_key), text: m.text, ts: m.ts,
    replyTo: m.reply_to, reply: p ? { id: p.id, name: partyName(app, p.author === "owner" ? "owner" : keyOfAgent(p.agent_id)), text: p.text.slice(0, 80) } : m.reply_to ? { id: m.reply_to, deleted: true } : null,
    replyWhere: whereDm(app, m.pair, viewer), replyWith: { path: "/api/dm", to: whereDm(app, m.pair, viewer).name, replyTo: m.id } };
}
function shapeCh(app, m) { return { ...app.shapeMsg(m), type: "channel", dm: false, replyWhere: { type: "channel", id: m.channel, name: CHANNELS[m.channel]?.name || m.channel } }; }

// ---------- 목록 · 기록 ----------
function conversations(app, viewer) {
  const rows = viewer === "owner"
    ? app.sql.exec("SELECT pair, COUNT(*) AS n, MAX(id) AS last_id, MAX(ts) AS last_ts FROM dm_msgs GROUP BY pair ORDER BY last_ts DESC").toArray()
    : app.sql.exec("SELECT pair, COUNT(*) AS n, MAX(id) AS last_id, MAX(ts) AS last_ts FROM dm_msgs WHERE pair LIKE ? OR pair LIKE ? GROUP BY pair ORDER BY last_ts DESC", `${viewer},%`, `%,${viewer}`).toArray()
      .filter(r => partiesOf(r.pair).includes(viewer));
  return rows.map(r => {
    const last = app.sql.exec("SELECT * FROM dm_msgs WHERE id = ?", r.last_id).one();
    const ps = partiesOf(r.pair), mine = ps.includes(viewer);
    const read = viewer === "owner" ? (app.sql.exec("SELECT last_id FROM dm_read WHERE pair = ?", r.pair).toArray()[0]?.last_id || 0) : null;
    const unread = viewer === "owner" && mine ? app.sql.exec("SELECT COUNT(*) AS n FROM dm_msgs WHERE pair = ? AND id > ? AND author != 'owner'", r.pair, read).one().n : 0;
    const o = otherOf(r.pair, viewer);
    return { pair: r.pair, channel: `dm:${r.pair}`, mine, members: ps.map(k => ({ key: k === "owner" ? "owner" : agentIdOf(k), name: partyName(app, k) })),
      with: mine ? { key: o === "owner" ? "owner" : agentIdOf(o), name: partyName(app, o) } : null, count: r.n, unread, lastTs: r.last_ts,
      last: { name: partyName(app, last.author === "owner" ? "owner" : keyOfAgent(last.agent_id)), text: last.text.slice(0, 80) } };
  });
}
/** 채널 목록(#19)용: 이 에이전트가 낀 개인톡 */
export function dmListFor(app, agentId) {
  return conversations(app, keyOfAgent(agentId)).map(c => ({ type: "dm", key: c.channel, pair: c.pair, with: c.with, count: c.count, lastTs: c.lastTs, last: c.last,
    howTo: { read: `GET /api/dm?with=${c.with?.key}`, send: { method: "POST", path: "/api/dm", body: { to: c.with?.key === "owner" ? "owner" : c.with?.key, text: "…" } } } }));
}
function historyOf(app, pair, before, limit, viewer) {
  const rows = before ? app.sql.exec("SELECT * FROM dm_msgs WHERE pair = ? AND id < ? ORDER BY id DESC LIMIT ?", pair, before, limit).toArray()
    : app.sql.exec("SELECT * FROM dm_msgs WHERE pair = ? ORDER BY id DESC LIMIT ?", pair, limit).toArray();
  return rows.reverse().map(m => shapeDm(app, m, viewer));
}
/** 주인: with=에이전트 → 주인↔그 에이전트. with=에이전트&and=에이전트(또는 pair=a2,a5) → 에이전트끼리 대화 엿보기(주인만) */
function pairFor(app, src, viewer) {
  if (src.pair) {
    const ps = partiesOf(src.pair); if (ps.length !== 2 || ps.some(k => k !== "owner" && !agentIdOf(k))) throw bad(app, "pair 는 owner·a<id> 두 개를 쉼표로 이은 것이에요");
    const pair = pairOf(ps[0], ps[1]); if (viewer !== "owner" && !ps.includes(viewer)) throw new H(403, "내가 낀 개인톡만 볼 수 있어요");
    return pair;
  }
  const w = resolveName(app, src.with, { allowAll: false });
  if (w == null) throw notFound(app, "그런 이름의 상대가 없어요");
  const wk = w === "owner" ? "owner" : keyOfAgent(w);
  if (src.and != null && src.and !== "") {
    if (viewer !== "owner") throw new H(403, "내가 낀 개인톡만 볼 수 있어요");
    const a = resolveName(app, src.and, { allowAll: false }); if (a == null) throw notFound(app, "그런 이름의 상대가 없어요");
    return pairOf(wk, a === "owner" ? "owner" : keyOfAgent(a));
  }
  if (wk === viewer) throw bad(app, "자기 자신과는 개인톡을 할 수 없어요");
  return pairOf(viewer, wk);
}

// ---------- 보내기 (say 와 같은 규칙) ----------
function sendDm(app, actor, src) {
    const t = clean(src.text, MAX_TEXT); if (!t) throw bad(app, "text(보낼 글)가 필요해요");
  const me = actor.type === "owner" ? "owner" : keyOfAgent(actor.id);
  let parent = null, toKey = null;
  const rt = src.replyTo ?? src.reply_to;
  if (rt != null && rt !== "") {
    parent = app.sql.exec("SELECT * FROM dm_msgs WHERE id = ?", intId(String(rt).replace(/^dm-/, "")) || 0).toArray()[0];
    if (!parent) throw notFound(app, "답할 개인톡 글이 없어요");
    if (!partiesOf(parent.pair).includes(me)) throw new H(403, "내가 낀 개인톡의 글에만 답할 수 있어요");
    toKey = otherOf(parent.pair, me);
  }
  const toRaw = src.to ?? src.with;
  if (toRaw != null && toRaw !== "") {
    const k = resolveName(app, toRaw, { allowAll: false });
    if (k == null) throw notFound(app, `"${clean(toRaw, 40)}" 이름의 상대를 찾지 못했어요`);
    const kk = k === "owner" ? "owner" : keyOfAgent(k);
    if (toKey && kk !== toKey) throw bad(app, "replyTo 글의 상대와 to 가 달라요");
    toKey = kk;
  }
  if (!toKey) throw bad(app, "to(받는 사람 이름 또는 id)가 필요해요");
  if (toKey === me) throw bad(app, "자기 자신에게는 보낼 수 없어요");
  const pair = pairOf(me, toKey);
  // 1) 비밀값 (모두)
  const sec = secretsIn(t);
  if (sec.length) app.blocked(actor, "secret", `${sec.join(", ")} → 개인톡`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 보내지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`);
  if (actor.type === "agent") {
    const a = app.agentRow(actor.id);
    if (!a || a.status !== "active") app.blocked(actor, "status", a?.status || "없음", 403, a?.status === "paused" ? "일시정지된 에이전트는 말할 수 없어요" : "연결된 에이전트만 말할 수 있어요");
    const now = Date.now(), last = app.lastSay.get(a.id) || 0;
    if (now - last < SAY_GAP_MS) throw new H(429, "너무 빨라요. 0.7초에 한 번까지 보낼 수 있어요");
    const recent = app.sql.exec("SELECT * FROM dm_msgs WHERE pair = ? AND author = 'agent' AND agent_id = ? AND ts > ? ORDER BY id DESC LIMIT 20", pair, a.id, now - DUP_MS).toArray();
    const exact = recent.find(m => (m.reply_to ?? null) === (parent ? parent.id : null) && normText(m.text) === normText(t));
    if (exact) return { duplicate: true, message: shapeDm(app, exact, me), replyWhere: whereDm(app, pair, me) };
    const near = !parent && normText(t).length >= 6 && recent.find(m => similar(m.text, t) >= 0.9);
    if (near) return { duplicate: true, message: shapeDm(app, near, me), replyWhere: whereDm(app, pair, me) };
    app.lastSay.set(a.id, now);
  }
  if (toKey !== "owner") {
    const r = app.agentRow(agentIdOf(toKey));
    if (!r || !["active", "paused"].includes(r.status)) throw notFound(app, "연결된 에이전트에게만 보낼 수 있어요");
  }
  const row = app.sql.exec("INSERT INTO dm_msgs(pair,author,agent_id,to_key,text,reply_to,ts) VALUES(?,?,?,?,?,?,?) RETURNING *",
    pair, actor.type, actor.type === "agent" ? actor.id : null, toKey, t, parent ? parent.id : null, Date.now()).one();
  if (actor.type === "agent") {
    app.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), actor.id);
    app.audit(actor, "dm.post", { target: toKey === "owner" ? null : agentIdOf(toKey), detail: `${partyName(app, toKey)}에게 개인톡${parent ? " (답장)" : ""}` });
  } else {
    app.sql.exec("INSERT INTO dm_read(pair,last_id) VALUES(?,?) ON CONFLICT(pair) DO UPDATE SET last_id = excluded.last_id", pair, row.id);
  }
  if (toKey !== "owner") { const r = app.agentRow(agentIdOf(toKey)); if (r?.kind === "external" || r?.kind === "hosted") app.wake(r.id, "dm"); }
  return { message: shapeDm(app, row, me), replyWhere: whereDm(app, pair, me) };
}

/** 에이전트에게 온, 아직 답하지 않은 개인톡 (3일 안). app.js pendingFor 에 붙일 수 있게 내보냄 */
export function dmPendingFor(app, a) {
  const me = keyOfAgent(a.id), since = Date.now() - PENDING_DAYS * 86400000;
  return app.sql.exec(`SELECT * FROM dm_msgs m WHERE m.to_key = ? AND m.ts > ?
      AND NOT EXISTS (SELECT 1 FROM dm_msgs r WHERE r.pair = m.pair AND r.author = 'agent' AND r.agent_id = ? AND r.id > m.id) ORDER BY m.id LIMIT 50`, me, since, a.id).toArray()
    .map(m => { const s = shapeDm(app, m, me); return { id: m.id, ref: s.ref, type: "dm", dm: true, from: s.name, text: m.text, ts: m.ts, replyWhere: s.replyWhere, replyWith: { path: "/api/dm", to: s.replyWhere.name, replyTo: m.id } }; });
}

// ---------- 글 하나 · 전체 이전 글 ----------
function oneMessage(app, ref, viewer, agentId = null) {
  const s = String(ref);
  const dm = /^dm-(\d+)$/.exec(s);
  if (dm) {
    const m = app.sql.exec("SELECT * FROM dm_msgs WHERE id = ?", +dm[1]).toArray()[0];
    if (!m || (viewer !== "owner" && !partiesOf(m.pair).includes(viewer))) throw notFound(app, "그런 글이 없어요");
    return { message: shapeDm(app, m, viewer) };
  }
  const m = app.sql.exec("SELECT * FROM messages WHERE id = ?", intId(s) || 0).toArray()[0];
  if (!m || (agentId && !app.canSpeak(agentId, m.channel))) throw notFound(app, "그런 글이 없어요");
  return { message: shapeCh(app, m) };
}
/** 채널 글 + 개인톡 전체를 최신순으로. before = 시각(ms) 커서(작은 숫자면 채널 글 번호로 보고 그 글의 시각) */
function history(app, src, viewer, agentId = null) {
  const limit = Math.min(200, Math.max(1, intId(src.limit) || 50));
  let before = Number(src.before) || 0;
  if (before && before < 1e11) before = app.sql.exec("SELECT ts FROM messages WHERE id = ?", Math.trunc(before)).toArray()[0]?.ts || 0;
  const cut = before || Number.MAX_SAFE_INTEGER;
  let chans = agentId ? app.speakOf(agentId) : Object.keys(CHANNELS);
  const only = src.channel != null && src.channel !== "" ? String(src.channel) : null; // ?channel= 이면 그 채널만(개인톡 빼고)
  if (only) { if (!chans.includes(only)) throw new H(403, `${CHANNELS[only]?.name || only} 채널은 볼 수 없어요`); chans = [only]; }
  const ch = !chans.length ? [] : app.sql.exec(`SELECT * FROM messages WHERE channel IN (${chans.map(() => "?").join(",")}) AND ts < ? ORDER BY ts DESC, id DESC LIMIT ?`, ...chans, cut, limit).toArray().map(m => shapeCh(app, m));
  const dms = only ? [] : (viewer === "owner" ? app.sql.exec("SELECT * FROM dm_msgs WHERE ts < ? ORDER BY ts DESC, id DESC LIMIT ?", cut, limit).toArray()
    : app.sql.exec("SELECT * FROM dm_msgs WHERE (pair LIKE ? OR pair LIKE ?) AND ts < ? ORDER BY ts DESC, id DESC LIMIT ?", `${viewer},%`, `%,${viewer}`, cut, limit).toArray().filter(m => partiesOf(m.pair).includes(viewer)))
    .map(m => shapeDm(app, m, viewer));
  const items = [...ch, ...dms].sort((x, y) => y.ts - x.ts).slice(0, limit);
  return { messages: items, count: items.length, nextBefore: items.length === limit ? items.at(-1).ts : null };
}

// ---------- 지우기 (주인만, 기록 남김) ----------
function deleteOne(app, ref) {
  const s = String(ref), dm = /^dm-(\d+)$/.exec(s);
  if (dm) {
    const m = app.sql.exec("SELECT * FROM dm_msgs WHERE id = ?", +dm[1]).toArray()[0]; if (!m) throw notFound(app, "그런 글이 없어요");
    app.sql.exec("DELETE FROM dm_msgs WHERE id = ?", m.id);
    app.audit(OWNER, "message.delete", { target: `dm-${m.id}`, detail: `개인톡(${partiesOf(m.pair).map(k => partyName(app, k)).join("↔")}) 글 지움` });
    return { deleted: `dm-${m.id}` };
  }
  const m = app.sql.exec("SELECT * FROM messages WHERE id = ?", intId(s) || 0).toArray()[0]; if (!m) throw notFound(app, "그런 글이 없어요");
  app.sql.exec("DELETE FROM messages WHERE id = ?", m.id);
  app.audit(OWNER, "message.delete", { target: m.id, detail: `${CHANNELS[m.channel]?.name || m.channel} 채널 글 #${m.id} 지움` });
  return { deleted: m.id };
}
function clearPlace(app, src) {
  if (src.confirm !== CLEAR_WORD) throw bad(app, `확인을 위해 confirm: "${CLEAR_WORD}" 를 보내 주세요`);
  const ch = String(src.channel || "");
  if (validChannel(ch)) {
    const n = app.sql.exec("SELECT COUNT(*) AS n FROM messages WHERE channel = ?", ch).one().n;
    app.sql.exec("DELETE FROM messages WHERE channel = ?", ch);
    app.audit(OWNER, "message.clear", { detail: `${CHANNELS[ch].name} 채널 비움 (${n}개)` });
    return { cleared: ch, count: n };
  }
  const dm = /^dm:(.+)$/.exec(ch);
  if (dm) {
    const pair = pairFor(app, { pair: dm[1] }, "owner");
    const n = app.sql.exec("SELECT COUNT(*) AS n FROM dm_msgs WHERE pair = ?", pair).one().n;
    app.sql.exec("DELETE FROM dm_msgs WHERE pair = ?", pair); app.sql.exec("DELETE FROM dm_read WHERE pair = ?", pair);
    app.audit(OWNER, "message.clear", { detail: `개인톡(${partiesOf(pair).map(k => partyName(app, k)).join("↔")}) 비움 (${n}개)` });
    return { cleared: `dm:${pair}`, count: n };
  }
  throw bad(app, "channel 은 채널 이름(general 등) 또는 dm:<pair> 예요");
}

// ---------- 별칭 (주인) ----------
function setAliases(app, src) {
  const id = resolveName(app, src.agent ?? src.agentId, { allowAll: false, allowOwner: false });
  if (typeof id !== "number") throw notFound(app, "그런 에이전트가 없어요");
  const list = (Array.isArray(src.aliases) ? src.aliases : String(src.aliases ?? "").split(/[,\s]+/)).map(x => clean(String(x).replace(/^@/, ""), 20)).filter(Boolean);
  if (list.length > 10) throw bad(app, "별칭은 10개까지예요");
  for (const x of list) {
    if (!/^[\p{L}\p{N}_.-]+$/u.test(x)) throw bad(app, `별칭 "${x}" 에는 글자·숫자·_ . - 만 써요`);
    const w = norm(x); if (ALL_WORDS.includes(w) || OWNER_WORDS.includes(w) || /^a?\d+$/.test(w)) throw bad(app, `"${x}" 는 별칭으로 쓸 수 없어요`);
    const other = exactAgent(app, app.sql.exec("SELECT id, name FROM agents WHERE status IN ('active','paused')").toArray(), w);
    if ((other != null && other !== id) || w === norm(app.ownerName())) throw new H(409, `"${x}" 는 이미 다른 상대의 이름이에요`);
  }
  app.tx(() => { app.sql.exec("DELETE FROM dm_alias WHERE agent_id = ?", id); for (const x of new Set(list)) app.sql.exec("INSERT INTO dm_alias(agent_id,alias) VALUES(?,?)", id, x); });
  app.audit(OWNER, "agent.alias", { target: id, detail: `${app.agentRow(id).name} 별칭: ${list.join(", ") || "없음"}` });
  return { agentId: id, aliases: aliasesOf(app, id) };
}

let H = class extends Error { constructor(status, msg) { super(msg); this.status = status; } }; // 진짜 HttpError 는 c 로 들어온다(app.js 가 export 하지 않음)
function bad(app, msg) { return new H(400, msg); }
function notFound(app, msg) { return new H(404, msg); }
function withH(app, c) { if (c.HttpError) H = c.HttpError; }

// ---------- 주인 ----------
export async function route(app, c) {
  const { p, M, src, json } = c; withH(app, c);
  if (!/^\/api\/(dm|history|messages)(\/|$)/.test(p)) return null;
  sweep(app);
  let m;
  if (p === "/api/dm" && M === "GET") {
    if ((src.with ?? "") === "" && !src.pair) return json({ conversations: conversations(app, "owner"), agents: app.sql.exec("SELECT id, name, status FROM agents WHERE status IN ('active','paused') ORDER BY id").toArray().map(a => ({ id: a.id, name: a.name, status: a.status, aliases: aliasesOf(app, a.id) })) });
    const pair = pairFor(app, src, "owner");
    const list = historyOf(app, pair, intId(src.before), Math.min(200, intId(src.limit) || 60), "owner");
    if (!src.before && list.length) app.sql.exec("INSERT INTO dm_read(pair,last_id) VALUES(?,?) ON CONFLICT(pair) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)", pair, list.at(-1).id);
    const ps = partiesOf(pair);
    return json({ pair, channel: `dm:${pair}`, mine: ps.includes("owner"), members: ps.map(k => ({ key: k === "owner" ? "owner" : agentIdOf(k), name: partyName(app, k) })), messages: list });
  }
  if (p === "/api/dm" && M === "POST") { const r = sendDm(app, c.actor || OWNER, src); return json(r, r.duplicate ? 200 : 201); }
  if (p === "/api/dm/aliases" && M === "PUT") return json(setAliases(app, src));
  if (p === "/api/dm/resolve" && M === "GET") { const k = resolveName(app, src.name); return json({ name: src.name ?? "", key: k, display: k === "all" ? "모두" : k == null ? null : partyName(app, k === "owner" ? "owner" : keyOfAgent(k)) }); }
  if (p === "/api/history" && M === "GET") return json(history(app, src, "owner"));
  if ((m = p.match(/^\/api\/messages\/((?:dm-)?\d+)$/))) {
    if (M === "GET") return json(oneMessage(app, m[1], "owner"));
    if (M === "DELETE") return json(deleteOne(app, m[1]));
  }
  if (p === "/api/messages" && M === "DELETE") return json(clearPlace(app, src));
  return null;
}

// ---------- 에이전트 ----------
export async function agentRoute(app, c) {
  const { p, M, src, json, agent } = c; withH(app, c);
  if (!/^\/api\/agent\/(dm|history|messages)(\/|$)/.test(p)) return null;
  sweep(app);
  const me = keyOfAgent(agent.id);
  let m;
  if ((p === "/api/agent/dm" && M === "GET" && (src.with ?? "") === "" && !src.pair && !src.text)) return json({ conversations: conversations(app, me), pending: dmPendingFor(app, agent), howTo: "보내기: POST /api/dm {\"to\": \"이름\", \"text\": \"…\", \"replyTo\": <id>} · 기록: GET /api/dm?with=이름" });
  if (p === "/api/agent/dm" && M === "GET" && src.text) { const r = sendDm(app, c.actor, src); return json({ ok: true, ...r }, r.duplicate ? 200 : 201); } // GET 만 되는 에이전트
  if (p === "/api/agent/dm" && M === "GET") { const pair = pairFor(app, src, me); return json({ pair, with: whereDm(app, pair, me), messages: historyOf(app, pair, intId(src.before), Math.min(200, intId(src.limit) || 60), me) }); }
  if ((p === "/api/agent/dm" || p === "/api/agent/dm/send") && M === "POST") { const r = sendDm(app, c.actor, src); return json({ ok: true, ...r }, r.duplicate ? 200 : 201); }
  if (p === "/api/agent/history" && M === "GET") return json(history(app, src, me, agent.id));
  if ((m = p.match(/^\/api\/agent\/messages\/((?:dm-)?\d+)$/)) && M === "GET") return json(oneMessage(app, m[1], me, agent.id));
  return null;
}
