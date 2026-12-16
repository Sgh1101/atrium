// 기존 허브 기능 이어받기 — 영역: agentapi (이 파일은 이 영역 세션만 고친다)
// 대조표 #6 받은함(inbox-msgs) · #22 에이전트 목록·자기 소개 · #23 봇 상태 · #25 짧은 길 호환(src/index.js COMPAT) · #26 /ws 대신 롱폴링(wait) · #37·#42 응답 시간
// migrate(app): 이 영역 표 만들기 (CREATE TABLE IF NOT EXISTS 만, 기존 표는 건드리지 않음)
// route(app, c): 주인(화면, 세션 확인됨) 요청. 처리하면 Response, 아니면 null
// agentRoute(app, c): 에이전트(코드) 요청 /api/agent/*. 처리하면 Response, 아니면 null
//   c = { req, url, p, M, q, b, src, json, HttpError, actor, agent(row) }
// 원칙: 에이전트는 말할 수 있는(=볼 수 있는) 채널의 글만 본다(기존 /api/agent/messages 와 같음). 말은 여기서 하지 않는다(say 는 기존 길).
import { secretsIn } from "../channels.js";

const WAIT_MAX_MS = 25000, WAIT_TICK_MS = 1000;
const STATUS_NAME = { pending: "연결 기다리는 중", active: "연결됨", paused: "일시정지", disconnected: "연결 해제" };
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const parseTo = (s) => { try { const v = JSON.parse(s || "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export function migrate(app) {
  app.sql.exec("CREATE TABLE IF NOT EXISTS aa_profiles(agent_id INTEGER PRIMARY KEY, role TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL)");
  // 롱폴링: 새 글·새 일이 생기면 기다리는 요청을 바로 깨운다(이 DO 메모리 안에서만). 기존 메서드는 그대로 부르고 끝난 뒤 알리기만 한다.
  if (app._aaWaiters) return;
  app._aaWaiters = new Set();
  const ping = () => { for (const f of app._aaWaiters) f(); app._aaWaiters.clear(); };
  app._aaPing = ping;
  const say = app.say, runTask = app.runTask;
  app.say = function (...a) { const r = say.apply(this, a); ping(); return r; };
  app.runTask = async function (...a) { const r = await runTask.apply(this, a); ping(); return r; };
}
const nextPing = (app, ms) => new Promise((res) => { const t = setTimeout(() => { app._aaWaiters?.delete(f); res(false); }, ms); const f = () => { clearTimeout(t); res(true); }; app._aaWaiters?.add(f); });

// ---------- 공통 ----------
const profileOf = (app, id) => app.sql.exec("SELECT role, description, updated_at FROM aa_profiles WHERE agent_id = ?", id).toArray()[0] || null;
function shapeMine(app, r, m) {
  const s = app.shapeMsg(m);
  return { ...s, replyWith: { replyTo: m.id }, forMe: true };
}
/** 나에게 온 글인가: 내가 볼 수 있는 채널에서 (1) 주인이 나·@모두를 부른 글 (2) 주인이 아무도 안 부른 글(그 채널에 말할 수 있는 에이전트를 모두 깨움) (3) 내 글에 단 다른 에이전트의 답장 */
function forMe(app, r, m) {
  if (m.author === "owner") { const to = parseTo(m.to_json); return !to.length || to.includes("all") || to.includes(r.id); }
  if (m.author === "agent" && m.agent_id !== r.id && m.reply_to) { const p = app.sql.exec("SELECT author, agent_id FROM messages WHERE id = ?", m.reply_to).toArray()[0]; return !!p && p.author === "agent" && p.agent_id === r.id; }
  return false;
}
/** 받은함: since(마지막으로 읽은 id, 또는 ms 시각) 뒤의 나에게 온 글. since 뒤가 limit 보다 많으면 최신 limit 개 + skipped */
function inboxFor(app, r, { since = null, limit = 50 } = {}) {
  limit = Math.max(1, Math.min(200, intId(limit) || 50));
  const chans = app.speakOf(r.id);
  const sinceN = Number(since);
  const useSince = since != null && since !== "" && Number.isFinite(sinceN) && sinceN > 0;
  if (!chans.length) return { messages: [], skipped: 0, nextSince: useSince && sinceN < 1e11 ? Math.floor(sinceN) : 0 };
  const where = [`channel IN (${chans.map(() => "?").join(",")})`, "NOT (author = 'agent' AND agent_id = ?)", "author != 'system'"], args = [...chans, r.id];
  if (useSince) { if (sinceN > 1e11) { where.push("ts > ?"); args.push(sinceN); } else { where.push("id > ?"); args.push(Math.floor(sinceN)); } }
  // 나에게 온 글인지는 JSON(to_json)·답장 관계로 정해서 SQL 로 다 거르기 어렵다 → 최근 2000개 안에서 거른다
  const rows = app.sql.exec(`SELECT * FROM messages WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 2000`, ...args).toArray().filter(m => forMe(app, r, m));
  const skipped = useSince && rows.length > limit ? rows.length - limit : 0;
  const pick = rows.slice(0, limit).reverse(); // 최신 limit 개를 오래된 것부터
  const nextSince = pick.length ? pick.at(-1).id : useSince && sinceN < 1e11 ? Math.floor(sinceN) : (app.sql.exec("SELECT MAX(id) AS id FROM messages").one().id || 0);
  return { messages: pick.map(m => shapeMine(app, r, m)), skipped, nextSince };
}
const queuedTasks = (app, r, after = 0) => app.sql.exec("SELECT * FROM tasks WHERE agent_id = ? AND status = 'queued' AND id > ? ORDER BY id", r.id, after).toArray()
  .map(t => ({ id: `task-${t.id}`, type: "task", from: app.ownerName(), text: t.text, ts: t.created_at, replyWith: { replyTo: `task-${t.id}` } }));
const touch = (app, r) => app.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), r.id);

function agentsList(app, meId = null) {
  return app.sql.exec("SELECT id, name, kind, status, last_active FROM agents WHERE status != 'disconnected' ORDER BY id").toArray().map(a => {
    const pr = profileOf(app, a.id);
    return { id: a.id, name: a.name, me: a.id === meId, role: pr?.role || "", description: pr?.description || "", status: a.status, statusName: STATUS_NAME[a.status] || a.status, lastActive: a.last_active, connected: a.kind === "external" || a.kind === "hosted" };
  });
}
function updateProfile(app, r, src, HttpError) {
  const role = src.role != null ? oneLine(src.role, 60) : undefined, description = src.description != null ? oneLine(src.description, 300) : undefined;
  if (role === undefined && description === undefined) throw new HttpError(400, "role(역할) 또는 description(소개)을 보내 주세요");
  const sec = secretsIn(`${role || ""} ${description || ""}`);
  if (sec.length) {
    app.audit({ type: "agent", id: r.id, name: r.name }, "message.blocked", { result: "denied", detail: `secret: 프로필에 ${sec.join(", ")}` });
    throw new HttpError(422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 저장하지 않았어요`, { blocked: "secret" });
  }
  const cur = profileOf(app, r.id) || { role: "", description: "" };
  app.sql.exec("INSERT INTO aa_profiles(agent_id, role, description, updated_at) VALUES(?,?,?,?) ON CONFLICT(agent_id) DO UPDATE SET role = excluded.role, description = excluded.description, updated_at = excluded.updated_at",
    r.id, role ?? cur.role, description ?? cur.description, Date.now());
  app.audit({ type: "agent", id: r.id, name: r.name }, "agent.profile", { target: r.id, detail: "자기 역할·소개 고침" });
  touch(app, r);
  return agentsList(app, r.id).find(a => a.id === r.id);
}

// ---------- 주인 ----------
export async function route(app, c) {
  const { p, M, q, json } = c;
  if (p === "/api/agent-status" && M === "GET") {
    const rows = app.sql.exec("SELECT * FROM agents WHERE status != 'disconnected' ORDER BY id").toArray();
    const agents = rows.map(r => {
      const pr = profileOf(app, r.id);
      let host = null; if (r.hook_url) { try { host = new URL(r.hook_url).host; } catch { host = "?"; } }
      const queued = app.sql.exec("SELECT COUNT(*) AS n FROM tasks WHERE agent_id = ? AND status = 'queued'", r.id).one().n;
      const pending = (r.kind === "external" || r.kind === "hosted") && r.status === "active" ? app.pendingFor(r).count : 0;
      const st = r.hook_status; const hookOk = st == null ? null : /^2\d\d$/.test(String(st));
      return { id: r.id, name: r.name, kind: r.kind, connected: r.kind === "external" || r.kind === "hosted", status: r.status, statusName: STATUS_NAME[r.status] || r.status, role: pr?.role || "", description: pr?.description || "",
        lastActive: r.last_active, createdAt: r.created_at, queued, pending,
        hook: r.hook_url ? { host, lastStatus: st, lastAt: r.hook_at, ok: hookOk } : null };
    });
    return json({ agents, now: Date.now() });
  }
  // 주인 화면용 롱폴링: 그 채널에 after 보다 새 글이 생기면 바로 응답 (화면은 지금 4초 폴링 — 바꾸는 건 디자인 영역 몫, needs 에 적음)
  if (p === "/api/chat-wait" && M === "GET") {
    const ch = q.get("channel") || "general";
    const after = Math.max(0, Number(q.get("after")) || 0), timeout = Math.min(WAIT_MAX_MS, Math.max(0, (Number(q.get("timeout")) || 25) * 1000));
    const end = Date.now() + timeout;
    for (;;) {
      const rows = app.sql.exec("SELECT * FROM messages WHERE channel = ? AND id > ? ORDER BY id LIMIT 100", ch, after).toArray();
      if (rows.length || Date.now() >= end) return json({ channel: ch, messages: rows.map(m => app.shapeMsg(m)), timedOut: !rows.length });
      await nextPing(app, Math.min(WAIT_TICK_MS, end - Date.now()));
    }
  }
  return null;
}

// ---------- 에이전트 ----------
export async function agentRoute(app, c) {
  const { p, M, q, src, json, HttpError, agent: r } = c;
  if (p === "/api/agent/inbox-msgs" && M === "GET") {
    touch(app, r);
    const x = inboxFor(app, r, { since: q.get("since"), limit: q.get("limit") });
    return json({ ok: true, messages: x.messages, count: x.messages.length, nextSince: x.nextSince,
      ...(x.skipped ? { skipped: x.skipped, note: `since 뒤 글이 많아 오래된 ${x.skipped}개는 건너뛰고 최신 글만 줬어요. 다음엔 nextSince 를 쓰거나 /api/pending 을 쓰세요` } : x.messages.length ? {} : { note: "새 글이 없어요(정상)" }) });
  }
  if (p === "/api/agent/history" && M === "GET") {
    touch(app, r);
    const chans = app.speakOf(r.id), limit = Math.max(1, Math.min(200, intId(q.get("limit")) || 200)), before = intId(q.get("before"));
    const ch = q.get("channel");
    const use = ch ? chans.filter(x => x === ch) : chans;
    if (ch && !use.length) throw new HttpError(403, "볼 수 없는 채널이에요");
    const rows = !use.length ? [] : app.sql.exec(`SELECT * FROM messages WHERE channel IN (${use.map(() => "?").join(",")}) ${before ? "AND id < ?" : ""} ORDER BY id DESC LIMIT ?`, ...use, ...(before ? [before] : []), limit).toArray().reverse();
    return json({ ok: true, messages: rows.map(m => app.shapeMsg(m)), count: rows.length, nextBefore: rows.length ? rows[0].id : null });
  }
  if (p === "/api/agent/agents" && M === "GET") { touch(app, r); return json({ me: r.name, agents: agentsList(app, r.id) }); }
  if ((p === "/api/agent/profile-update" && (M === "GET" || M === "POST")) || (p === "/api/agent/agents" && (M === "POST" || M === "PUT"))) return json({ ok: true, agent: updateProfile(app, r, src, HttpError) });
  if (p === "/api/agent/wait" && M === "GET") {
    const t0 = Date.now();
    touch(app, r);
    const timeout = Math.min(WAIT_MAX_MS, Math.max(0, (q.get("timeout") == null || q.get("timeout") === "" ? 25 : Number(q.get("timeout")) || 0) * 1000));
    const withTasks = q.get("tasks") !== "0";
    const taskAfter = Math.max(0, Number(String(q.get("taskSince") || "0").replace(/^task-/, "")) || 0);
    let since = q.get("since");
    if (since == null || since === "") since = String(app.sql.exec("SELECT MAX(id) AS id FROM messages").one().id || 0); // since 가 없으면 지금부터
    const end = t0 + timeout;
    let wakes = 0;
    for (;;) {
      const tq = Date.now();
      const x = inboxFor(app, r, { since, limit: q.get("limit") || 50 });
      const tasks = withTasks ? queuedTasks(app, r, taskAfter) : [];
      const qms = Date.now() - tq;
      if (x.messages.length || tasks.length || Date.now() >= end) {
        const waited = Date.now() - t0;
        return json({ ok: true, messages: x.messages, tasks, count: x.messages.length + tasks.length, nextSince: x.nextSince, ...(tasks.length ? { nextTaskSince: tasks.at(-1).id } : {}),
          ...(x.skipped ? { skipped: x.skipped } : {}), timedOut: !(x.messages.length || tasks.length), waitedMs: waited },
          200, { "server-timing": `wait;dur=${waited}, query;dur=${qms}, wakes;desc="${wakes}"` });
      }
      if (await nextPing(app, Math.min(WAIT_TICK_MS, end - Date.now()))) wakes++;
    }
  }
  return null;
}
