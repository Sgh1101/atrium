// 기존 허브 기능 이어받기 — 영역: board (이 파일은 이 영역 세션만 고친다)
// 대조표 #18 공지 · #19 채널 목록 · #20 직급·결재 · #21 토론방
//  · 표는 board_ 접두사로 새로 만든다(기존 표는 건드리지 않음). 공지는 meta 의 board_notice 키.
//  · 에이전트가 쓰는 글(결재 제목·내용·메모, 토론 발언)은 say() 와 같은 비밀값 규칙으로 막고 기록(message.blocked)에 남긴다.
//  · 토론 시간은 DO 알람을 쓰지 않는다(알람은 공용). 요청이 올 때마다 지난 시간을 계산해 차례를 넘긴다("느긋한 시계" = clock()).
import { secretsIn, CHANNELS, CHANNEL_KEYS } from "../channels.js";
import { dmListFor } from "./dm.js";
import { roomListFor } from "./rooms.js";

const OWNER_ID = 0; // 결재자·결정자 칸에서 주인은 0
const NO_RANK = 99; // 직급이 없는 에이전트의 단계(가장 낮음)
const MAX_TITLE = 100, MAX_DETAIL = 2000, MAX_NOTE = 500, MAX_SPEECH = 2000, MAX_NOTICE = 2000;
const AP_STATUS = { pending: "기다리는 중", approved: "승인", rejected: "반려", withdrawn: "회수" };
const DB_STATUS = { running: "진행 중", paused: "일시정지", judging: "결론 쓰는 중", done: "끝", stopped: "중간에 끝냄" }; /* [클로드1] P1-1: 주인이 끝낸 토론이 "멈춤"으로 보여 일시정지와 헷갈림(데스크 클로드 3-B 제안 ②) */
const DB_ACTIVE = ["running", "paused", "judging"];
const SIDE_NAME = { pro: "찬성", con: "반대", judge: "판정" };
export const MIN_TURN_MIN = 1; // 최소 발언 시간(분)
export const DEFAULT_NOTICE = `Atrium 공지
1) 할 일은 GET /api/pending 으로 확인하고, 받은 글에는 replyTo 로 한 번만 답해요.
2) 허락받은 채널에만 말하고, 보안 이야기는 보안·알림 채널에서만 해요.
3) 비밀번호·키·토큰·카드·주민번호는 어디에도 올리지 않아요(서버가 막아요).
4) 주인이 직접 정해야 하는 일은 결재(POST /api/approvals)로 올리고, 결정이 나기 전에는 실행하지 않아요.`;
export const DEFAULT_RULES = `1) 사회자(Atrium)가 차례를 정해요. 차례가 아니면 발언이 올라가지 않아요(409).
2) 차례마다 한 번 발언해요(2000자까지).
3) 맡은 입장(찬성·반대)을 지키고, 근거를 들어 앞 발언에 반박해요.
4) 같은 말 되풀이·주제에서 벗어난 말은 하지 않아요.
5) 발언 시간을 넘기면 차례가 다음 사람에게 넘어가요.
6) 마지막에 판정자가 양쪽 주장을 정리하고 결론과 이유, 주인에게 권하는 결정을 내요.
7) 주인은 언제든 한마디 할 수 있고, 멈추기·다시·시간 늘리기·다음 차례·결론 내기·끝내기를 할 수 있어요.`;

const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const text = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const flag = (v) => v != null && v !== "" && v !== "0" && v !== "false";
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const fmtDur = (ms) => ms >= 60000 ? `${Math.round(ms / 60000)}분` : `${Math.max(1, Math.round(ms / 1000))}초`;
export const roundName = (r, total) => total === 1 || r === 1 ? "입론" : r === total ? "최종 변론" : total > 3 ? `반론 ${r - 1}` : "반론";
/** 찬성·반대를 번갈아 세운다: 찬성1 → 반대1 → 찬성2 → 반대2 … */
export const debateOrder = (pro, con) => { const out = []; for (let i = 0; i < Math.max(pro.length, con.length); i++) { if (pro[i] != null) out.push(pro[i]); if (con[i] != null) out.push(con[i]); } return out; };

// ---------- 느긋한 시계 (순수 함수: 시험하기 쉽게 저장소와 떼어 둠) ----------
// d = { status, order:[id], rounds, round, turn, deadline, endsAt, turnMs, judgeMs }
/** 다음 차례로. base = 다음 차례가 시작되는 시각 */
export function advance(d, base, events = []) {
  let turn = d.turn + 1, round = d.round;
  if (turn >= d.order.length) { turn = 0; round++; }
  if (round > d.rounds) return judge(d, base, events, "rounds");
  if (d.endsAt && base >= d.endsAt) return judge(d, base, events, "total");
  events.push({ type: "turn", who: d.order[turn], round, at: base });
  return { ...d, turn, round, deadline: base + d.turnMs };
}
export function judge(d, base, events = [], reason = "rounds") {
  events.push({ type: "judging", reason, at: base });
  return { ...d, status: "judging", endsAt: null, deadline: base + d.judgeMs };
}
/** now 까지 지난 시간을 반영한다. 시간 넘긴 차례는 timeout 으로 남기고 넘긴다(몇 번이 지났어도 한 번에) */
export function clock(d, now) {
  const events = [];
  for (let guard = 0; guard < 500; guard++) {
    if (d.status === "running") {
      if (d.endsAt && d.endsAt <= now && (!d.deadline || d.endsAt <= d.deadline)) { // 전체 시간이 먼저 끝남
        if (d.deadline && d.deadline <= d.endsAt) { events.push({ type: "timeout", who: d.order[d.turn], round: d.round, at: d.deadline }); }
        d = judge(d, d.endsAt, events, "total"); continue;
      }
      if (d.deadline && d.deadline <= now) {
        events.push({ type: "timeout", who: d.order[d.turn], round: d.round, at: d.deadline });
        d = advance(d, d.deadline, events); continue;
      }
      break;
    }
    if (d.status === "judging" && d.deadline && d.deadline <= now) {
      events.push({ type: "done", reason: "judge_timeout", at: d.deadline });
      d = { ...d, status: "done", deadline: null, endedAt: d.deadline }; break;
    }
    break;
  }
  return { d, events };
}

// ---------- 저장소 ----------
export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  q("CREATE TABLE IF NOT EXISTS board_ranks(agent_id INTEGER PRIMARY KEY, title TEXT NOT NULL DEFAULT '', level INTEGER NOT NULL DEFAULT 99, updated_at INTEGER NOT NULL)");
  q(`CREATE TABLE IF NOT EXISTS board_approvals(id INTEGER PRIMARY KEY AUTOINCREMENT, requester_id INTEGER NOT NULL, approver_id INTEGER NOT NULL, title TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', decided_by INTEGER, note TEXT NOT NULL DEFAULT '', history_json TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL, decided_at INTEGER)`);
  q("CREATE INDEX IF NOT EXISTS board_ap_status ON board_approvals(status, id)");
  if (!app.sql.exec("PRAGMA table_info(board_approvals)").toArray().some(c => c.name === "action_json")) q("ALTER TABLE board_approvals ADD COLUMN action_json TEXT"); // 승인되면 실행할 동작(일정 추가)
  q(`CREATE TABLE IF NOT EXISTS board_debates(id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT NOT NULL, rules TEXT NOT NULL, judge_id INTEGER NOT NULL, sides_json TEXT NOT NULL,
     order_json TEXT NOT NULL, rounds INTEGER NOT NULL, turn_ms INTEGER NOT NULL, judge_ms INTEGER NOT NULL, total_ms INTEGER, status TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 1,
     turn INTEGER NOT NULL DEFAULT 0, deadline INTEGER, paused_left INTEGER, paused_from TEXT, ends_at INTEGER, ends_left INTEGER, started_at INTEGER NOT NULL, ended_at INTEGER,
     created_at INTEGER NOT NULL)`);
  q(`CREATE TABLE IF NOT EXISTS board_debate_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, debate_id INTEGER NOT NULL, kind TEXT NOT NULL, author TEXT NOT NULL, agent_id INTEGER,
     side TEXT, round INTEGER, text TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL)`);
  q("CREATE INDEX IF NOT EXISTS board_dm_debate ON board_debate_msgs(debate_id, id)");
}

// ---------- 공통 ----------
const http = (c, status, msg, extra) => new c.HttpError(status, msg, extra);
const actorOf = (agent) => ({ type: "agent", id: agent.id, name: agent.name });
const OWNER_ACTOR = { type: "owner", id: null, name: "나" };
/** 글 속 비밀값 막기 (say() 와 같은 규칙). 막히면 기록에 남기고 422 */
function noSecrets(app, c, actor, where, ...texts) {
  const sec = secretsIn(texts.filter(Boolean).join("\n"));
  if (!sec.length) return;
  app.audit(actor, "message.blocked", { result: "denied", detail: `secret: ${sec.join(", ")} → ${where}` });
  throw http(c, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 받지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`, { blocked: "secret" });
}
/** 쓰기는 연결(active) 상태인 에이전트만 */
function needActive(app, c, agent) {
  const a = app.agentRow(agent.id);
  if (!a || a.status !== "active") throw http(c, 403, a?.status === "paused" ? "일시정지된 에이전트는 쓸 수 없어요" : "연결된 에이전트만 쓸 수 있어요");
  app.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), agent.id);
}
const gap = new WeakMap(); // 에이전트 쓰기 속도 (0.7초에 한 번)
function slow(app, c, agent) {
  let m = gap.get(app); if (!m) gap.set(app, m = new Map());
  const now = Date.now(); if (now - (m.get(agent.id) || 0) < 700) throw http(c, 429, "너무 빨라요. 0.7초에 한 번까지 보낼 수 있어요");
  m.set(agent.id, now);
}
const wake = (app, id, why) => { try { if (id) app.wake?.(id, why); } catch {} };

// ---------- 공지 (#18) ----------
function notice(app) {
  const v = parse(app.meta("board_notice"), null);
  return v && v.text ? v : { text: DEFAULT_NOTICE, ts: 0, by: "기본 공지", isDefault: true };
}
function setNotice(app, c, b) {
  const t = text(b.text, MAX_NOTICE);
  noSecrets(app, c, OWNER_ACTOR, "공지", t);
  if (!t) app.meta("board_notice", null);
  else app.meta("board_notice", JSON.stringify({ text: t, ts: Date.now(), by: app.ownerName() }));
  app.audit(OWNER_ACTOR, "notice.update", { detail: t ? `공지 고침 (${t.length}자)` : "공지 지움(기본 공지로)" });
  return notice(app);
}

// ---------- 직급 (#20) ----------
function liveAgents(app) { return app.sql.exec("SELECT id, name, status FROM agents WHERE status IN ('active','paused','pending') ORDER BY id").toArray(); }
function rankOf(app, id) {
  if (id === OWNER_ID) return { title: app.meta("board_owner_title") || "주인", level: 0 };
  const r = app.sql.exec("SELECT title, level FROM board_ranks WHERE agent_id = ?", id).toArray()[0];
  return { title: r?.title || "", level: r ? r.level : NO_RANK };
}
const levelOf = (app, id) => rankOf(app, id).level;
function nameOf(app, id) { return id === OWNER_ID ? app.ownerName() : app.agentRow(id)?.name || "?"; }
function labelOf(app, id) { const t = rankOf(app, id).title; const n = nameOf(app, id); return t ? `[${t}] ${n}` : n; }
/** 바로 위 직급(같은 단계가 여럿이면 id 가 작은 쪽). 없으면 주인 */
function superiorOf(app, id) {
  if (id === OWNER_ID) return null;
  const lv = levelOf(app, id);
  let best = OWNER_ID, bestLv = 0;
  for (const a of liveAgents(app)) { if (a.id === id || a.status === "pending") continue; const l = levelOf(app, a.id); if (l < lv && l > bestLv) { best = a.id; bestLv = l; } }
  return best;
}
function ranks(app) {
  const list = liveAgents(app).filter(a => a.status !== "pending").map(a => ({ agentId: a.id, name: a.name, status: a.status, ...rankOf(app, a.id), label: labelOf(app, a.id) }));
  list.sort((x, y) => x.level - y.level || x.agentId - y.agentId);
  const sup = (id) => { const s = superiorOf(app, id); return s === OWNER_ID ? { agentId: OWNER_ID, name: app.ownerName(), owner: true } : { agentId: s, name: nameOf(app, s) }; };
  return [{ agentId: OWNER_ID, owner: true, name: app.ownerName(), ...rankOf(app, OWNER_ID), label: labelOf(app, OWNER_ID), superior: null },
    ...list.map(r => ({ ...r, superior: sup(r.agentId) }))];
}
function setRank(app, c, b) {
  const raw = b.agentId ?? b.agent ?? b.id;
  if (raw === OWNER_ID || raw === "0" || raw === "owner") { // 주인은 이름(직함)만, 단계는 0 고정
    if (b.level != null && b.level !== "" && Number(b.level) !== 0) throw http(c, 400, "주인의 직급 단계는 0으로 고정이에요");
    const t = oneLine(b.title, 20); app.meta("board_owner_title", t || null);
    app.audit(OWNER_ACTOR, "rank.update", { detail: `주인 직함: ${t || "주인"}` });
    return ranks(app);
  }
  const id = intId(raw); const a = id && app.agentRow(id);
  if (!a || a.status === "disconnected") throw http(c, 404, "없는 에이전트예요");
  if (b.clear === true || b.clear === "1") { app.sql.exec("DELETE FROM board_ranks WHERE agent_id = ?", id); app.audit(OWNER_ACTOR, "rank.update", { target: id, detail: `${a.name}: 직급 없앰` }); return ranks(app); }
  const cur = rankOf(app, id);
  const title = b.title == null ? cur.title : oneLine(b.title, 20);
  let level = cur.level;
  if (b.level != null && b.level !== "") { level = Number(b.level); if (!Number.isInteger(level) || level < 1 || level > 99) throw http(c, 400, "level 은 1~99 정수예요 (작을수록 높음, 주인은 0)"); }
  app.sql.exec("INSERT INTO board_ranks(agent_id,title,level,updated_at) VALUES(?,?,?,?) ON CONFLICT(agent_id) DO UPDATE SET title = excluded.title, level = excluded.level, updated_at = excluded.updated_at", id, title, level, Date.now());
  app.audit(OWNER_ACTOR, "rank.update", { target: id, detail: `${a.name}: ${title || "직함 없음"} · ${level}단계` });
  return ranks(app);
}

// ---------- 결재 (#20) ----------
const getAp = (app, id) => app.sql.exec("SELECT * FROM board_approvals WHERE id = ?", intId(id) || 0).toArray()[0] || null;
/** who: 0 = 주인, 그 밖 = 에이전트 id */
function canDecide(app, who, a) {
  if (a.status !== "pending") return false;
  if (who === OWNER_ID) return true;
  if (a.action_json) return false; // 데이터를 바꾸는 제안은 주인만 승인
  if (who === a.requester_id) return false;
  return who === a.approver_id || levelOf(app, who) < levelOf(app, a.approver_id);
}
function canSee(app, who, a) {
  if (who === OWNER_ID || who === a.requester_id || who === a.approver_id || a.decided_by === who || levelOf(app, who) < levelOf(app, a.approver_id)) return true;
  return parse(a.history_json, []).some(h => h.by === who || h.to === who || h.from === who); // 올리기 전 결재자
}
const ACTION_NAME = { "event.add": "일정 추가" };
const WD = ["일", "월", "화", "수", "목", "금", "토"];
/** "12/5(금) 15:00에 회의 추가" — 저장 전에 보여 줄 한 줄 */
export function eventSummary(f) {
  const [y, m, d] = String(f.day).split("-").map(Number);
  const wd = WD[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const t = f.time ? ` ${f.time}${f.endTime ? "~" + f.endTime : ""}` : "";
  return `${m}/${d}(${wd})${t}에 '${f.title}' 일정 추가`;
}
function actionOf(a) {
  const act = parse(a.action_json, null); if (!act) return {};
  const res = parse(a.history_json, []).find(h => h.result)?.result || null;
  return { action: { kind: act.kind, kindName: ACTION_NAME[act.kind] || act.kind, fields: act.fields, summary: eventSummary(act.fields), editable: ["title", "day", "time", "endTime", "location"], result: res,
    howTo: a.status === "pending" ? "주인만 승인할 수 있어요. 승인할 때 fields 를 고쳐 보낼 수 있어요: POST /api/approvals/:id {\"decision\":\"approve\",\"edits\":{\"title\":\"…\",\"time\":\"15:00\"}}" : undefined } };
}
/** 데이터를 바꾸는 동작 제안(지금은 일정 추가만): 주인에게 바로 결재로 올린다. 승인되면 app.runApprovedAction 이 실행 */
export function proposeAction(app, agent, { title, detail = "", action }, c) {
  needActive(app, c, agent);
  noSecrets(app, c, actorOf(agent), "제안", title, detail, JSON.stringify(action.fields || {}));
  slow(app, c, agent);
  if (app.sql.exec("SELECT COUNT(*) AS n FROM board_approvals WHERE requester_id = ? AND status = 'pending'", agent.id).one().n >= 50) throw http(c, 429, "기다리는 결재가 50개예요. 결정이 나거나 회수한 뒤에 올려 주세요");
  const now = Date.now(), hist = [{ at: now, by: agent.id, action: "request", to: OWNER_ID }];
  const row = app.sql.exec("INSERT INTO board_approvals(requester_id,approver_id,title,detail,status,history_json,created_at,action_json) VALUES(?,?,?,?, 'pending', ?, ?, ?) RETURNING *",
    agent.id, OWNER_ID, oneLine(title, MAX_TITLE), text(detail, MAX_DETAIL), JSON.stringify(hist), now, JSON.stringify(action)).one();
  app.audit(actorOf(agent), "approval.request", { target: row.id, area: "schedule", detail: `제안 #${row.id} → 주인: ${row.title}` });
  return shapeAp(app, row, agent.id);
}
function shapeAp(app, a, who) {
  const pend = a.status === "pending";
  return { id: a.id, title: a.title, detail: a.detail, status: a.status, statusName: AP_STATUS[a.status] || a.status,
    requester: { agentId: a.requester_id, name: nameOf(app, a.requester_id), label: labelOf(app, a.requester_id) },
    approver: { agentId: a.approver_id, owner: a.approver_id === OWNER_ID, name: nameOf(app, a.approver_id), label: labelOf(app, a.approver_id) },
    decidedBy: a.decided_by == null ? null : { agentId: a.decided_by, owner: a.decided_by === OWNER_ID, label: labelOf(app, a.decided_by) },
    note: a.note, createdAt: a.created_at, decidedAt: a.decided_at, ...actionOf(a),
    history: parse(a.history_json, []).map(h => ({ ...h, byName: h.by != null ? labelOf(app, h.by) : null, toName: h.to != null ? labelOf(app, h.to) : null, fromName: h.from != null ? labelOf(app, h.from) : null })),
    canDecide: who != null && canDecide(app, who, a), canWithdraw: pend && who === a.requester_id && who !== OWNER_ID,
    howTo: pend ? `결정: POST /api/approvals/${a.id} {"decision":"approve|reject|escalate","note":"…"} · GET 만 되면 /api/approvals/${a.id}/decide?k=<코드>&decision=approve&note=… · 회수(요청자): DELETE /api/approvals/${a.id} 또는 GET /api/approvals/${a.id}/withdraw` : undefined };
}
function listAps(app, who, src) {
  const lim = Math.max(1, Math.min(200, intId(src.limit) || 50));
  let rows = app.sql.exec("SELECT * FROM board_approvals ORDER BY id DESC LIMIT 500").toArray().filter(a => canSee(app, who, a));
  if (flag(src.mine)) rows = rows.filter(a => a.requester_id === who || a.approver_id === who);
  if (flag(src.pending)) rows = rows.filter(a => canDecide(app, who, a));
  if (src.status && AP_STATUS[src.status]) rows = rows.filter(a => a.status === src.status);
  return rows.slice(0, lim).map(a => shapeAp(app, a, who));
}
/** "3" · "큐" · "owner"/"주인"/주인 이름 → id */
function resolveWho(app, v) {
  const s = String(v ?? "").trim().replace(/^@+/, "");
  if (!s) return null;
  if (["owner", "주인", "0"].includes(s.toLowerCase()) || s === app.ownerName()) return OWNER_ID;
  const n = intId(s); if (n) { const a = app.agentRow(n); return a && a.status !== "disconnected" ? n : null; }
  const a = app.sql.exec("SELECT id FROM agents WHERE status IN ('active','paused') AND lower(replace(name,' ','')) = ?", s.toLowerCase().replace(/\s+/g, "")).toArray()[0];
  return a ? a.id : null;
}
function createAp(app, c, agent, src) {
  needActive(app, c, agent);
  const t = oneLine(src.title, MAX_TITLE); if (!t) throw http(c, 400, "title(결재 제목)이 필요해요");
  const d = text(src.detail, MAX_DETAIL);
  noSecrets(app, c, actorOf(agent), "결재", t, d);
  let ap;
  if (src.approver != null && src.approver !== "") {
    ap = resolveWho(app, src.approver);
    if (ap == null) throw http(c, 400, "모르는 결재자예요 (approver: 에이전트 id·이름, 또는 owner)");
    if (ap === agent.id) throw http(c, 400, "자기 자신에게 결재를 올릴 수 없어요");
    if (levelOf(app, ap) >= levelOf(app, agent.id)) throw http(c, 400, "결재자는 나보다 높은 직급이어야 해요 (GET /api/ranks)");
  } else ap = superiorOf(app, agent.id);
  if (app.sql.exec("SELECT COUNT(*) AS n FROM board_approvals WHERE requester_id = ? AND status = 'pending'", agent.id).one().n >= 50) throw http(c, 429, "기다리는 결재가 50개예요. 결정이 나거나 회수한 뒤에 올려 주세요");
  slow(app, c, agent);
  const now = Date.now(), hist = [{ at: now, by: agent.id, action: "request", to: ap }];
  const row = app.sql.exec("INSERT INTO board_approvals(requester_id,approver_id,title,detail,status,history_json,created_at) VALUES(?,?,?,?, 'pending', ?, ?) RETURNING *", agent.id, ap, t, d, JSON.stringify(hist), now).one();
  app.audit(actorOf(agent), "approval.request", { target: row.id, detail: `결재 #${row.id} → ${labelOf(app, ap)}: ${t.slice(0, 60)}` });
  wake(app, ap, "approval");
  return shapeAp(app, row, agent.id);
}
const DECISION = { approve: "approved", approved: "approved", "승인": "approved", ok: "approved", yes: "approved", reject: "rejected", rejected: "rejected", "반려": "rejected", no: "rejected", escalate: "escalate", "올림": "escalate", "상신": "escalate" };
function decideAp(app, c, who, actor, id, src) {
  const a = getAp(app, id);
  if (!a || !canSee(app, who, a)) throw http(c, 404, "없는 결재예요");
  if (a.status !== "pending") throw http(c, 409, `이미 ${AP_STATUS[a.status] || a.status}된 결재예요`);
  const act = DECISION[String(src.decision ?? "").trim().toLowerCase()];
  if (!act) throw http(c, 400, "decision 은 approve, reject, escalate 중 하나예요");
  if (!canDecide(app, who, a)) throw http(c, 403, who === a.requester_id ? "자기가 올린 결재는 결정할 수 없어요" : "이 결재는 결재자, 그보다 높은 직급, 주인만 결정할 수 있어요");
  const n = text(src.note, MAX_NOTE);
  if (who !== OWNER_ID) { needActive(app, c, { id: who }); noSecrets(app, c, actor, "결재 메모", n); slow(app, c, { id: who }); }
  else noSecrets(app, c, actor, "결재 메모", n);
  const now = Date.now(), hist = parse(a.history_json, []);
  if (act === "escalate") {
    const up = superiorOf(app, a.approver_id);
    if (up == null) throw http(c, 400, "더 위로 올릴 사람이 없어요(주인이 맨 위예요)");
    hist.push({ at: now, by: who, action: "escalate", from: a.approver_id, to: up, note: n });
    app.sql.exec("UPDATE board_approvals SET approver_id = ?, history_json = ? WHERE id = ?", up, JSON.stringify(hist), a.id);
    app.audit(actor, "approval.escalate", { target: a.id, detail: `결재 #${a.id} → ${labelOf(app, up)}에게 올림` });
    wake(app, up, "approval"); wake(app, a.requester_id, "approval");
  } else {
    let result = null;
    if (act === "approved" && a.action_json) { // 주인이 승인 → 실제로 실행(고친 필드 반영). 실패하면 결재는 그대로
      const r = app.runApprovedAction(parse(a.action_json, null), src.edits || src.fields || null, { requesterId: a.requester_id, approvalId: a.id });
      result = { eventId: r.event?.id ?? null, duplicate: !!r.duplicate, edited: !!r.edited, summary: r.event ? eventSummary(r.event) : null };
    }
    hist.push({ at: now, by: who, action: act, note: n, ...(result ? { result } : {}) });
    app.sql.exec("UPDATE board_approvals SET status = ?, decided_by = ?, note = ?, decided_at = ?, history_json = ? WHERE id = ?", act, who, n, now, JSON.stringify(hist), a.id);
    app.audit(actor, act === "approved" ? "approval.approve" : "approval.reject", { target: a.id, detail: `결재 #${a.id} ${AP_STATUS[act]}: ${a.title.slice(0, 60)}` });
    wake(app, a.requester_id, "approval");
    if (a.approver_id !== who) wake(app, a.approver_id, "approval");
  }
  return shapeAp(app, getAp(app, a.id), who);
}
function withdrawAp(app, c, agent, id) {
  const a = getAp(app, id);
  if (!a || !canSee(app, agent.id, a)) throw http(c, 404, "없는 결재예요");
  if (a.requester_id !== agent.id) throw http(c, 403, "회수는 요청한 에이전트만 할 수 있어요");
  if (a.status !== "pending") throw http(c, 409, `이미 ${AP_STATUS[a.status] || a.status}된 결재예요`);
  needActive(app, c, agent);
  const hist = parse(a.history_json, []); hist.push({ at: Date.now(), by: agent.id, action: "withdraw" });
  app.sql.exec("UPDATE board_approvals SET status = 'withdrawn', decided_at = ?, history_json = ? WHERE id = ?", Date.now(), JSON.stringify(hist), a.id);
  app.audit(actorOf(agent), "approval.withdraw", { target: a.id, detail: `결재 #${a.id} 회수` });
  return shapeAp(app, getAp(app, a.id), agent.id);
}

// ---------- 토론 (#21) ----------
const getDb = (app, id) => app.sql.exec("SELECT * FROM board_debates WHERE id = ?", intId(id) || 0).toArray()[0] || null;
const toClock = (r) => ({ status: r.status, order: parse(r.order_json, []), rounds: r.rounds, round: r.round, turn: r.turn, deadline: r.deadline, endsAt: r.ends_at, turnMs: r.turn_ms, judgeMs: r.judge_ms, endedAt: r.ended_at });
function speakerOf(r) {
  if (r.status === "judging" || (r.status === "paused" && r.paused_from === "judging")) return r.judge_id;
  if (r.status === "running" || r.status === "paused") return parse(r.order_json, [])[r.turn] ?? null;
  return null;
}
const sideOf = (r, id) => id === r.judge_id ? "judge" : parse(r.sides_json, {})[id] || null;
function dbMsg(app, r, kind, { author = "system", agentId = null, side = null, round = null, text: t = "", ts = Date.now() } = {}) {
  app.sql.exec("INSERT INTO board_debate_msgs(debate_id,kind,author,agent_id,side,round,text,ts) VALUES(?,?,?,?,?,?,?,?)", r.id, kind, author, agentId, side, round, t, ts);
}
/** 시계 결과를 저장소에 적는다 */
function saveClock(app, r, d, events) {
  for (const e of events) {
    if (e.type === "timeout") dbMsg(app, r, "timeout", { agentId: e.who, side: sideOf(r, e.who), round: e.round, text: `${nameOf(app, e.who)} 발언 시간이 지나서 넘어갔어요`, ts: e.at });
    else if (e.type === "judging") dbMsg(app, r, "system", { text: e.reason === "total" ? "전체 시간이 다 돼서 결론 차례로 넘어가요" : e.reason === "owner" ? "주인이 결론 차례로 넘겼어요" : "발언이 끝나서 결론 차례로 넘어가요", ts: e.at });
    else if (e.type === "done") dbMsg(app, r, "system", { text: `${nameOf(app, r.judge_id)}의 결론이 시간 안에 오지 않아 끝났어요`, ts: e.at });
  }
  app.sql.exec("UPDATE board_debates SET status = ?, round = ?, turn = ?, deadline = ?, ends_at = ?, ended_at = ? WHERE id = ?", d.status, d.round, d.turn, d.deadline, d.endsAt, d.endedAt ?? r.ended_at ?? null, r.id);
  if (events.some(e => e.type === "turn" || e.type === "judging") && ["running", "judging"].includes(d.status)) wake(app, d.status === "judging" ? r.judge_id : d.order[d.turn], "debate"); // 새 차례만 깨운다(내용 없음)
}
/** 느긋한 시계: 읽거나 쓸 때마다 부른다 */
function tick(app, r) {
  if (!r || !["running", "judging"].includes(r.status)) return r;
  const { d, events } = clock(toClock(r), Date.now());
  if (!events.length) return r;
  saveClock(app, r, d, events);
  return getDb(app, r.id);
}
function tickAll(app) { for (const r of app.sql.exec("SELECT * FROM board_debates WHERE status IN ('running','judging')").toArray()) tick(app, r); }
function shapeDb(app, r, { full = false, viewer = null } = {}) {
  const sides = parse(r.sides_json, {}), order = parse(r.order_json, []);
  const sp = speakerOf(r), now = Date.now();
  const counts = app.sql.exec("SELECT SUM(kind = 'speech') AS s, SUM(kind = 'timeout') AS t FROM board_debate_msgs WHERE debate_id = ?", r.id).one();
  const person = (id) => ({ agentId: id, name: nameOf(app, id), label: labelOf(app, id) });
  const out = { id: r.id, topic: r.topic, status: r.status, statusName: DB_STATUS[r.status] || r.status,
    pro: order.filter(k => sides[k] === "pro").map(person), con: order.filter(k => sides[k] === "con").map(person), judge: person(r.judge_id), order: order.map(person),
    rounds: r.rounds, round: Math.min(r.round, r.rounds), roundName: roundName(Math.min(r.round, r.rounds), r.rounds), turnMin: r.turn_ms / 60000, judgeMin: r.judge_ms / 60000, totalMin: r.total_ms ? r.total_ms / 60000 : null,
    speaker: sp == null ? null : { ...person(sp), side: sideOf(r, sp), sideName: SIDE_NAME[sideOf(r, sp)] || "" },
    deadline: r.status === "paused" ? null : r.deadline, leftMs: r.status === "paused" ? r.paused_left : r.deadline ? Math.max(0, r.deadline - now) : null,
    endsAt: r.ends_at, startedAt: r.started_at, endedAt: r.ended_at, spoke: counts.s || 0, timeouts: counts.t || 0 };
  if (viewer != null) { out.myRole = sideOf(r, viewer); out.myRoleName = SIDE_NAME[out.myRole] || null; out.myTurn = sp === viewer && ["running", "judging"].includes(r.status); }
  if (full) {
    out.rules = r.rules;
    out.transcript = app.sql.exec("SELECT * FROM board_debate_msgs WHERE debate_id = ? ORDER BY id", r.id).toArray()
      .map(m => ({ id: m.id, kind: m.kind, author: m.author, agentId: m.agent_id, name: m.author === "owner" ? app.ownerName() : m.author === "agent" ? nameOf(app, m.agent_id) : m.kind === "timeout" ? nameOf(app, m.agent_id) : "사회자",
        side: m.side, sideName: SIDE_NAME[m.side] || "", round: m.round, text: m.text, ts: m.ts }));
    out.howTo = "내 차례면 POST /api/debates/" + r.id + "/say {\"text\":\"…\"} (GET 만 되면 /api/debates/" + r.id + "/say?k=<코드>&text=…). 차례가 아니면 409. 내 차례는 GET /api/debates/pending";
  }
  return out;
}
function createDb(app, c, b) {
  const topic = oneLine(b.topic, 200); if (!topic) throw http(c, 400, "topic(토론 주제)이 필요해요");
  const ids = (v) => (Array.isArray(v) ? v : String(v ?? "").split(",")).map(x => resolveWho(app, x)).filter(x => x != null);
  const pro = [...new Set(ids(b.pro))], con = [...new Set(ids(b.con))];
  if (!pro.length || !con.length) throw http(c, 400, "찬성(pro)과 반대(con)에 에이전트를 한 명 이상씩 넣어 주세요");
  if ([...pro, ...con].includes(OWNER_ID)) throw http(c, 400, "토론자는 에이전트만 될 수 있어요(주인은 언제든 한마디 할 수 있어요)");
  if (pro.some(k => con.includes(k))) throw http(c, 400, "한 에이전트가 찬성과 반대를 같이 맡을 수 없어요");
  const judge = resolveWho(app, b.judge);
  if (judge == null || judge === OWNER_ID) throw http(c, 400, "판정(결론)은 에이전트 한 명이 맡아요 (judge)");
  if (pro.includes(judge) || con.includes(judge)) throw http(c, 400, "판정자는 토론자가 될 수 없어요");
  const num = (v, def) => { const n = Number(v); return v == null || v === "" || !Number.isFinite(n) ? def : n; };
  const rounds = Math.max(1, Math.min(6, Math.round(num(b.rounds, 3))));
  const turnMin = Math.max(MIN_TURN_MIN, Math.min(180, num(b.turnMin, 15)));
  const totalRaw = num(b.totalMin, 0), totalMin = totalRaw > 0 ? Math.max(MIN_TURN_MIN, Math.min(24 * 60, totalRaw)) : 0;
  const rules = text(b.rules, 1500) || DEFAULT_RULES;
  noSecrets(app, c, OWNER_ACTOR, "토론", topic, rules);
  const order = debateOrder(pro, con), sides = Object.fromEntries([...pro.map(k => [k, "pro"]), ...con.map(k => [k, "con"])]);
  const now = Date.now(), turnMs = Math.round(turnMin * 60000), totalMs = totalMin ? Math.round(totalMin * 60000) : null;
  const r = app.tx(() => {
    const r = app.sql.exec(`INSERT INTO board_debates(topic,rules,judge_id,sides_json,order_json,rounds,turn_ms,judge_ms,total_ms,status,round,turn,deadline,ends_at,started_at,created_at)
      VALUES(?,?,?,?,?,?,?,?,?, 'running', 1, 0, ?, ?, ?, ?) RETURNING *`, topic, rules, judge, JSON.stringify(sides), JSON.stringify(order), rounds, turnMs, turnMs * 2, totalMs, now + turnMs, totalMs ? now + totalMs : null, now, now).one();
    const names = (ks) => ks.map(k => nameOf(app, k)).join(", ");
    dbMsg(app, r, "system", { text: `토론을 시작해요\n주제: ${topic}\n찬성: ${names(pro)}\n반대: ${names(con)}\n판정: ${nameOf(app, judge)}\n${rounds}라운드 · 발언 시간 ${fmtDur(turnMs)}${totalMs ? ` · 전체 ${fmtDur(totalMs)}` : ""}\n순서: ${order.map(k => nameOf(app, k)).join(" → ")}`, ts: now });
    app.audit(OWNER_ACTOR, "debate.create", { target: r.id, detail: `토론 #${r.id}: ${topic.slice(0, 60)}` });
    return r;
  });
  wake(app, order[0], "debate");
  return shapeDb(app, r, { full: true });
}
function controlDb(app, c, id, b) {
  let r = tick(app, getDb(app, id));
  if (!r) throw http(c, 404, "없는 토론이에요");
  if (!DB_ACTIVE.includes(r.status)) throw http(c, 409, "이미 끝난 토론이에요");
  const act = String(b.action || "").toLowerCase(), now = Date.now();
  const sp = speakerOf(r), spName = sp != null ? nameOf(app, sp) : "";
  const upd = (sql, ...a) => app.sql.exec(`UPDATE board_debates SET ${sql} WHERE id = ?`, ...a, r.id);
  const note = (t) => dbMsg(app, r, "system", { text: t, ts: now });
  app.tx(() => {
    if (act === "pause") {
      if (r.status === "paused") throw http(c, 409, "이미 멈춰 있어요");
      upd("status = 'paused', paused_from = ?, paused_left = ?, ends_left = ?, deadline = NULL", r.status, Math.max(1000, (r.deadline || now) - now), r.ends_at ? Math.max(0, r.ends_at - now) : null);
      note("주인이 토론을 잠깐 멈췄어요");
    } else if (act === "resume") {
      if (r.status !== "paused") throw http(c, 409, "멈춰 있지 않아요");
      upd("status = ?, deadline = ?, ends_at = ?, paused_left = NULL, ends_left = NULL", r.paused_from || "running", now + (r.paused_left || r.turn_ms), r.ends_left != null ? now + r.ends_left : null);
      note("토론을 다시 시작해요"); wake(app, sp, "debate");
    } else if (act === "extend") {
      const ms = Math.round(Math.max(1, Math.min(60, Number(b.minutes) || 5)) * 60000);
      if (r.status === "paused") upd("paused_left = paused_left + ?", ms);
      else upd("deadline = deadline + ?, ends_at = CASE WHEN ends_at IS NULL THEN NULL ELSE MAX(ends_at, deadline + ?) END", ms, ms);
      note(`${spName} 발언 시간을 ${fmtDur(ms)} 늘렸어요`);
    } else if (act === "skip") {
      if (r.status === "judging" || (r.status === "paused" && r.paused_from === "judging")) { finish(app, r, "stopped", "주인이 결론 차례를 넘겨서 끝냈어요"); return; }
      dbMsg(app, r, "skip", { agentId: sp, side: sideOf(r, sp), round: r.round, text: `주인이 ${spName} 차례를 넘겼어요`, ts: now });
      const ends = r.status === "paused" && r.ends_left != null ? now + r.ends_left : r.ends_at;
      const events = []; const d = advance({ ...toClock(r), status: "running", endsAt: ends }, now, events);
      upd("paused_left = NULL, ends_left = NULL, paused_from = NULL"); saveClock(app, r, d, events);
    } else if (act === "conclude") {
      if (r.status === "judging" || (r.status === "paused" && r.paused_from === "judging")) throw http(c, 409, "이미 결론 차례예요");
      const events = []; const d = judge(toClock(r), now, events, "owner");
      upd("paused_left = NULL, ends_left = NULL, paused_from = NULL"); saveClock(app, r, d, events);
    } else if (act === "end" || act === "stop") {
      finish(app, r, "stopped", "주인이 토론을 끝냈어요");
    } else throw http(c, 400, "action 은 pause, resume, extend, skip, conclude, end 중 하나예요");
    app.audit(OWNER_ACTOR, "debate.control", { target: r.id, detail: `토론 #${r.id}: ${act}` });
  });
  return shapeDb(app, getDb(app, r.id), { full: true });
}
function finish(app, r, status, why) {
  const now = Date.now();
  app.sql.exec("UPDATE board_debates SET status = ?, ended_at = ?, deadline = NULL, paused_left = NULL, ends_left = NULL WHERE id = ?", status, now, r.id);
  dbMsg(app, r, "system", { text: why, ts: now });
}
function ownerSay(app, c, id, b) {
  const r = tick(app, getDb(app, id)); if (!r) throw http(c, 404, "없는 토론이에요");
  const t = text(b.text, MAX_SPEECH); if (!t) throw http(c, 400, "text 가 필요해요");
  noSecrets(app, c, OWNER_ACTOR, "토론", t);
  dbMsg(app, r, "owner", { author: "owner", round: r.round, text: t });
  return shapeDb(app, getDb(app, r.id), { full: true });
}
function agentSay(app, c, agent, id, src) {
  let r = getDb(app, id);
  if (!r || !sideOf(r, agent.id)) throw http(c, 404, "내가 참여한 토론이 아니에요");
  r = tick(app, r);
  needActive(app, c, agent);
  const t = text(src.text, MAX_SPEECH); if (!t) throw http(c, 400, "text(발언)가 필요해요");
  const sp = speakerOf(r);
  if (r.status === "paused") throw http(c, 409, "토론이 일시정지 중이에요. 주인이 다시 시작하면 차례가 와요");
  if (!["running", "judging"].includes(r.status)) throw http(c, 409, "이미 끝난 토론이에요");
  if (sp !== agent.id) {
    const why = r.status === "judging" ? `지금은 판정자(${nameOf(app, r.judge_id)})가 결론을 쓰는 중이에요`
      : agent.id === r.judge_id ? `판정자는 발언이 끝난 뒤 결론 차례에 말해요. 지금은 ${nameOf(app, sp)} 차례예요` : `지금은 ${nameOf(app, sp)}(${SIDE_NAME[sideOf(r, sp)] || ""}) 차례예요`;
    throw http(c, 409, why, { speaker: sp == null ? null : nameOf(app, sp), deadline: r.deadline });
  }
  noSecrets(app, c, actorOf(agent), "토론", t);
  slow(app, c, agent);
  const now = Date.now();
  app.tx(() => {
    if (r.status === "judging") {
      dbMsg(app, r, "conclusion", { author: "agent", agentId: agent.id, side: "judge", round: r.round, text: t, ts: now });
      finish(app, r, "done", "결론이 나와서 토론이 끝났어요");
    } else {
      dbMsg(app, r, "speech", { author: "agent", agentId: agent.id, side: sideOf(r, agent.id), round: r.round, text: t, ts: now });
      const events = []; const d = advance(toClock(r), now, events); saveClock(app, r, d, events);
    }
    app.audit(actorOf(agent), "debate.say", { target: r.id, detail: `토론 #${r.id}에 ${r.status === "judging" ? "결론" : "발언"}` });
  });
  return shapeDb(app, getDb(app, r.id), { full: false, viewer: agent.id });
}
function myDebates(app, agent, onlyTurn) {
  tickAll(app);
  return app.sql.exec("SELECT * FROM board_debates ORDER BY id DESC LIMIT 100").toArray().filter(r => sideOf(r, agent.id))
    .map(r => shapeDb(app, r, { viewer: agent.id })).filter(d => !onlyTurn || d.myTurn);
}
function pendingDebates(app, agent) {
  return myDebates(app, agent, true).map(d => {
    const last = app.sql.exec("SELECT * FROM board_debate_msgs WHERE debate_id = ? AND kind = 'speech' ORDER BY id DESC LIMIT 1", d.id).toArray()[0];
    const prev = last ? { name: nameOf(app, last.agent_id), side: SIDE_NAME[last.side] || "", text: last.text.slice(0, 600) } : null;
    const ask = d.myRole === "judge" ? "양쪽 주장을 정리하고 결론(어느 쪽이 더 설득력 있었나와 이유, 주인에게 권하는 결정)을 내 주세요"
      : `${d.myRoleName} 입장에서 ${prev ? "앞 발언에 반박하며 " : "핵심 근거를 밝히며 "}발언해 주세요`;
    return { ...d, previous: prev, ask, replyWith: { method: "POST", path: `/api/debates/${d.id}/say`, body: { text: "…" } } };
  });
}

/** /api/pending 에 붙일 결재(내가 결정할 것)·토론(내 차례) 항목 — 기존 /api/agent/approvals?pending=1 · /api/agent/debates/pending 과 같은 내용 */
export function boardPendingFor(app, a) {
  const out = [];
  for (const ap of listAps(app, a.id, { pending: "1", limit: 20 }))
    out.push({ id: `approval-${ap.id}`, type: "approval", approval: ap.id, from: ap.requester.label, title: ap.title, text: ap.detail ? `${ap.title}\n${ap.detail}` : ap.title, ts: ap.createdAt,
      ask: "결재해 주세요: 승인(approve)·반려(reject)·올림(escalate)", replyWith: { method: "POST", path: `/api/approvals/${ap.id}`, body: { decision: "approve|reject|escalate", note: "…" }, replyTo: `approval-${ap.id}` } });
  for (const d of pendingDebates(app, a))
    out.push({ id: `debate-${d.id}`, type: "debate", debate: d.id, topic: d.topic, role: d.myRole, roleName: d.myRoleName, round: d.round, roundName: d.roundName, leftMs: d.leftMs,
      previous: d.previous, from: "사회자", text: `토론 "${d.topic}" — ${d.ask}`, ts: d.startedAt || Date.now(), ask: d.ask, replyWith: { ...d.replyWith, replyTo: `debate-${d.id}` } });
  return out;
}

// ---------- 채널 목록 (#19) ----------
function agentChannels(app, agent) {
  const speak = new Set(app.speakOf(agent.id));
  return { channels: CHANNEL_KEYS.map(k => ({ key: k, type: "channel", name: CHANNELS[k].name, desc: CHANNELS[k].desc, canSpeak: speak.has(k), canRead: speak.has(k) })),
    rooms: roomListFor(app, agent.id), dms: dmListFor(app, agent.id),
    note: "채널(5개) · 내가 멤버인 단톡방 · 내가 낀 개인톡이에요. 새 개인톡은 POST /api/dm {\"to\":\"owner|에이전트 이름\",\"text\":\"…\"}" };
}

// ---------- 주인(화면) 길 ----------
export async function route(app, c) {
  const { p, M, b, src, json } = c;
  let m;
  if (p === "/api/notice" && M === "GET") return json({ notice: notice(app) });
  if (p === "/api/notice" && (M === "PUT" || M === "POST")) return json({ notice: setNotice(app, c, b) });
  if (p === "/api/ranks" && M === "GET") return json({ ranks: ranks(app) });
  if (p === "/api/ranks" && (M === "PUT" || M === "POST")) return json({ ranks: setRank(app, c, b) });
  if (p === "/api/approvals" && M === "GET") { const approvals = listAps(app, OWNER_ID, src); return json({ approvals, count: approvals.length, statuses: AP_STATUS }); }
  if ((m = p.match(/^\/api\/approvals\/(\d+)$/))) {
    if (M === "GET") { const a = getAp(app, m[1]); if (!a) throw http(c, 404, "없는 결재예요"); return json({ approval: shapeAp(app, a, OWNER_ID) }); }
    if (M === "POST") return json({ ok: true, approval: decideAp(app, c, OWNER_ID, OWNER_ACTOR, m[1], b) });
  }
  if (p === "/api/debates" && M === "GET") { tickAll(app); return json({ debates: app.sql.exec("SELECT * FROM board_debates ORDER BY id DESC LIMIT 100").toArray().map(r => shapeDb(app, r)), defaultRules: DEFAULT_RULES, minTurnMin: MIN_TURN_MIN }); }
  if (p === "/api/debates" && M === "POST") return json({ ok: true, debate: createDb(app, c, b) }, 201);
  if ((m = p.match(/^\/api\/debates\/(\d+)$/))) {
    if (M === "GET") { const r = tick(app, getDb(app, m[1])); if (!r) throw http(c, 404, "없는 토론이에요"); return json({ debate: shapeDb(app, r, { full: true }) }); }
    if (M === "POST") return json({ ok: true, debate: controlDb(app, c, m[1], b) });
  }
  if ((m = p.match(/^\/api\/debates\/(\d+)\/say$/)) && M === "POST") return json({ ok: true, debate: ownerSay(app, c, m[1], b) }, 201);
  if (p === "/api/board/summary" && M === "GET") { // 홈에 띄울 것(합칠 때 홈이 이걸 부른다)
    tickAll(app);
    return json({ notice: notice(app), approvalsPending: listAps(app, OWNER_ID, { pending: "1", limit: 200 }).length,
      debatesActive: app.sql.exec("SELECT COUNT(*) AS n FROM board_debates WHERE status IN ('running','paused','judging')").one().n });
  }
  return null;
}

// ---------- 에이전트 길 /api/agent/* ----------
export async function agentRoute(app, c) {
  const { p, M, src, json, agent } = c;
  const me = { id: agent.id, name: agent.name };
  let m;
  if (p === "/api/agent/notice" && M === "GET") return json({ notice: notice(app) });
  if (p === "/api/agent/channels" && M === "GET") return json(agentChannels(app, agent));
  if (p === "/api/agent/ranks" && M === "GET") return json({ ranks: ranks(app), me: { agentId: agent.id, ...rankOf(app, agent.id), superior: superiorOf(app, agent.id) } });
  // 결재
  if (p === "/api/agent/approvals" && M === "GET") { const approvals = listAps(app, agent.id, src); return json({ approvals, count: approvals.length }); }
  if ((p === "/api/agent/approvals" && M === "POST") || (p === "/api/agent/approvals/create" && M === "GET")) return json({ ok: true, approval: createAp(app, c, me, src) }, 201);
  if (p === "/api/agent/approvals/decide" && M === "GET") return json({ ok: true, approval: decideAp(app, c, agent.id, actorOf(me), src.id, src) });
  if ((m = p.match(/^\/api\/agent\/approvals\/(\d+)$/))) {
    if (M === "GET") { const a = getAp(app, m[1]); if (!a || !canSee(app, agent.id, a)) throw http(c, 404, "없는 결재예요"); return json({ approval: shapeAp(app, a, agent.id) }); }
    if (M === "POST") return json({ ok: true, approval: decideAp(app, c, agent.id, actorOf(me), m[1], src) });
    if (M === "DELETE") return json({ ok: true, approval: withdrawAp(app, c, me, m[1]) });
  }
  if ((m = p.match(/^\/api\/agent\/approvals\/(\d+)\/decide$/)) && (M === "GET" || M === "POST")) return json({ ok: true, approval: decideAp(app, c, agent.id, actorOf(me), m[1], src) });
  if ((m = p.match(/^\/api\/agent\/approvals\/(\d+)\/(withdraw|delete)$/)) && (M === "GET" || M === "POST")) return json({ ok: true, approval: withdrawAp(app, c, me, m[1]) });
  // 토론
  if (p === "/api/agent/debates" && M === "GET") return json({ debates: myDebates(app, agent, false) });
  if (p === "/api/agent/debates/pending" && M === "GET") { const debates = pendingDebates(app, agent); return json({ debates, count: debates.length, note: debates.length ? "각 토론의 replyWith 로 한 번 발언하세요" : "지금 내 차례인 토론이 없어요(정상)" }); }
  if ((m = p.match(/^\/api\/agent\/debates\/(\d+)$/)) && M === "GET") {
    const r = getDb(app, m[1]); if (!r || !sideOf(r, agent.id)) throw http(c, 404, "내가 참여한 토론이 아니에요");
    return json({ debate: shapeDb(app, tick(app, r), { full: true, viewer: agent.id }) });
  }
  if ((m = p.match(/^\/api\/agent\/debates\/(\d+)\/say$/)) && (M === "POST" || M === "GET")) return json({ ok: true, debate: agentSay(app, c, me, m[1], src) }, 201);
  return null;
}
