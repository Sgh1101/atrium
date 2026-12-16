// Atrium 사용자 서버 (Durable Object 하나 = 사용자 한 명의 데이터). 저장은 DO 안의 SQLite.
// 원칙
//  · 에이전트의 데이터 접근은 모두 guard() 를 지난다. 권한은 기본 꺼짐, 바꾸면 기록, 즉시 적용.
//  · 에이전트의 말은 모두 say() 를 지난다: 비밀값 차단 → 말할 수 있는 곳 → 주제 규칙(보안은 보안·알림 채널에서만) → 맡은 글 → 속도 → 중복.
//  · 여러 단계로 바꾸는 일은 트랜잭션으로(중간에 실패하면 아무것도 안 바뀜).

import { DurableObject } from "cloudflare:workers";
import { kstDay, addDays, dayMs, validDay, validTime, whenText, monthStart, monthEnd, sameEvent, guessEventCat, EVENT_CATS, extractEvents } from "./lib/time.js";
import { parseWon, txnKind, guessCat, KIND_NAME, CATS, draftFromPayment } from "./lib/money.js";
import { sha256hex, randomToken } from "./lib/crypto.js";
import { AREAS, MODES, AREA_KEYS, MODE_KEYS, PermissionDenied, permName, validArea, validMode } from "./perm.js";
import { TEMPLATES, EXAMPLES, validKind, kindInfo, respond } from "./agents.js";
import { CHANNELS as INBOX_CHANNELS, INBOX_CATS, classify, seedInbox, nextTestItem } from "./inbox.js";
import { CHANNELS, CHANNEL_KEYS, validChannel, DEFAULT_SPEAK, TOPICS, TOPIC_KEYS, topicsOf, secretsIn, normText, similar } from "./channels.js";
import { validHookUrl, cleanHeaderName, sendWake, HOOK_DEBOUNCE_MS } from "./webhook.js";
import { SEED_PROFILE, SEED_ACCOUNTS, seedTxns, seedEvents, SEED_AGENTS } from "./seed.js";
import { AgentService, DurableStore, handleAtrium } from "./phase1/index.js";
import { maybeSync as intgMaybeSync, holidayList, ruleCategory } from "./parity/integrations.js"; // 공휴일·구글 캘린더 자동 가져오기, 일정 종류 규칙
import { proposeAction, eventSummary } from "./parity/board.js";
import { handleMcp } from "./mcp.js";
import { acceptSocket, notifyOwner, notifyAgent, onSocketMessage } from "./realtime.js";
import { seal, unseal, canSeal, isSealed } from "./lib/seal.js";
import * as hosted from "./hosted.js"; // 호스트형 에이전트(서버가 대신 AI 회사 API 호출) · 체험 비서
import { seedRoom } from "./parity/rooms.js";
import { parityMigrate, parityRoute, parityAgentRoute, parityPending, parityPriority, parityOnMessage, parityExport, parityReset, parityInternal, parityBeforeDelete, parityEventChanged, parityTxnPosted } from "./parity/index.js"; // 기존 허브 기능 이어받기 (영역별 src/parity/*.js) // 1단계(클로드1): API 키 에이전트 /api/atrium/*

const SCHEMA = 2;
const REMIND = [0, 5, 10, 30, 60, 1440];
const STATUS_NAME = { pending: "연결 기다리는 중", active: "연결됨", paused: "일시정지", disconnected: "연결 해제" };
const OWNER = { type: "owner", id: null, name: "나" };
const SYSTEM = { type: "system", id: null, name: "앱" };
const CODE_ABC = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // 헷갈리는 0 O 1 I 뺌
const CONNECT_MS = 15 * 60000;
const DUP_EXACT_MS = 10 * 60000, DUP_SIMILAR_MS = 30 * 60000, SAY_GAP_MS = 700, CLAIM_DAYS = 3;
const AUDIT_KEEP_MS = 365 * 86400000;
// 에이전트가 연결하면 받는 사용법. 주인이 붙여 넣는 안내문과 /api/rules 에 같이 쓴다
const HOW_TO = {
  auth: "모든 요청에 내 에이전트 코드를 X-Entry-Code 헤더로(또는 Authorization: Bearer, GET 만 되면 ?k=) 붙여요",
  check: "GET /api/pending — 아직 답 안 한, 나에게 온 일·글·결재(approval-…)·내 차례 토론(debate-…)만 와요(빈 목록이면 할 일 없음). 5분마다, 또는 웹훅으로 깨면",
  reply: "POST /api/messages {\"replyTo\": <id>, \"text\": \"…\"} — 일(task-…)이면 일 답변, 글이면 그 채널에 답장, 토론(debate-…)이면 발언, 결재(approval-…)면 decision(approve·reject·escalate)도 함께. GET 만 되면 /api/send?k=<코드>&replyTo=<id>&text=<URL 인코딩한 글>",
  say: "POST /api/messages {\"channel\": \"general|security|schedule|money|alerts\", \"text\": \"…\"} (GET: /api/send?k=&channel=&text=)",
  wake: "POST /api/webhook {\"url\": \"https://…\", \"header\": \"Authorization\", \"secret\": \"…\"} (GET: /api/webhook/set?k=&url=) — 할 일이 생기면 내용 없이 깨우기만 해요",
  write: "POST /api/events {\"title\":\"…\",\"day\":\"2026-12-05\",\"time\":\"15:00\"} — 일정 추가 제안(일정 쓰기 권한 필요). 바로 저장되지 않고 주인이 승인하면 들어가요(202 + 한 줄 요약). 다른 쓰기는 아직 없어요",
  mcp: "MCP: POST /mcp (Authorization: Bearer <코드>) — atrium_pending · atrium_reply · atrium_debate_say 등 같은 기능을 도구로",
  rules: "GET /api/rules — 지금 내가 말할 수 있는 곳·볼 수 있는 정보·주제 규칙",
};

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });
class HttpError extends Error { constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; } }
const bad = (m) => new HttpError(400, m);
const notFound = (m = "없어요") => new HttpError(404, m);
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const text = (s, n) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, n);
// 비밀값을 주소(?k= · ?secret=)로 받는 옛 방식: 이 날까지만(옛 에이전트 유예). 바꾸려면 var URL_SECRET_UNTIL=YYYY-MM-DD
export const URL_SECRET_UNTIL = "2027-03-01";
const urlSecretsClosed = (env) => Date.now() >= Date.parse((env.URL_SECRET_UNTIL || URL_SECRET_UNTIL) + "T00:00:00+09:00");
const parseJ = (v) => { if (v == null) return null; try { return JSON.parse(v); } catch { return null; } };
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const chName = (c) => `${CHANNELS[c]?.name || c} 채널`;
const eventSnap = (e) => ({ title: e.title, day: e.day, time: e.time ?? null, endTime: e.endTime ?? null, location: e.location || "" });
const iga = (n) => { const c = String(n).charCodeAt(String(n).length - 1); return c >= 0xac00 && c <= 0xd7a3 ? ((c - 0xac00) % 28 ? "이" : "가") : "이(가)"; };

export class App extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env; this.sql = ctx.storage.sql;
    this.lastSay = new Map(); this.hookAt = new Map(); this.hookTimer = new Map();
    this.migrate();
  }

  // ---------- 저장소 ----------
  migrate() {
    const q = (s) => this.sql.exec(s);
    q("CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT)");
    q("CREATE TABLE IF NOT EXISTS fails(key TEXT PRIMARY KEY, n INTEGER NOT NULL, first_at INTEGER NOT NULL, locked_until INTEGER NOT NULL DEFAULT 0)");
    q(`CREATE TABLE IF NOT EXISTS agents(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', token_hash TEXT,
       connect_hash TEXT, connect_expires INTEGER, replaces INTEGER, replaced_by INTEGER, created_at INTEGER NOT NULL, last_active INTEGER, ended_at INTEGER,
       hook_url TEXT, hook_header TEXT, hook_secret TEXT, hook_status TEXT, hook_at INTEGER)`);
    q("CREATE TABLE IF NOT EXISTS grants(agent_id INTEGER NOT NULL, area TEXT NOT NULL, mode TEXT NOT NULL, granted_at INTEGER NOT NULL, PRIMARY KEY(agent_id, area, mode))");
    q("CREATE TABLE IF NOT EXISTS speak(agent_id INTEGER NOT NULL, channel TEXT NOT NULL, PRIMARY KEY(agent_id, channel))");
    q("CREATE TABLE IF NOT EXISTS topic_rules(topic TEXT PRIMARY KEY, on_ INTEGER NOT NULL)");
    q(`CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL, actor_id INTEGER, actor_name TEXT NOT NULL,
       action TEXT NOT NULL, area TEXT, target TEXT, result TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '')`);
    { const cols = this.sql.exec("PRAGMA table_info(audit)").toArray().map(c => c.name); // 행동 기록 전/후 · 승인한 사람 (13)
      for (const [c, t] of [["before_json", "TEXT"], ["after_json", "TEXT"], ["approved_by", "TEXT"]]) if (!cols.includes(c)) q(`ALTER TABLE audit ADD COLUMN ${c} ${t}`); }
    q(`CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '',
       need_area TEXT, need_mode TEXT, created_at INTEGER NOT NULL, answered_at INTEGER)`);
    q(`CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, author TEXT NOT NULL, agent_id INTEGER, text TEXT NOT NULL,
       to_json TEXT NOT NULL DEFAULT '[]', reply_to INTEGER, ts INTEGER NOT NULL)`);
    q("CREATE INDEX IF NOT EXISTS msg_ch ON messages(channel, id)");
    q("CREATE INDEX IF NOT EXISTS msg_reply ON messages(reply_to)");
    q(`CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, day TEXT NOT NULL, time TEXT, end_time TEXT, location TEXT NOT NULL DEFAULT '',
       note TEXT NOT NULL DEFAULT '', remind_min INTEGER, category TEXT NOT NULL DEFAULT 'etc', status TEXT NOT NULL DEFAULT 'confirmed', source TEXT NOT NULL DEFAULT 'owner',
       created_by TEXT NOT NULL DEFAULT '나', inbox_id INTEGER, reminded_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    q("CREATE INDEX IF NOT EXISTS events_day ON events(day)");
    q("CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, type TEXT NOT NULL, opening INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)");
    q(`CREATE TABLE IF NOT EXISTS txns(id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, kind TEXT NOT NULL, amount INTEGER NOT NULL, account_id INTEGER NOT NULL, to_account_id INTEGER,
       category TEXT NOT NULL, memo TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'posted', source TEXT NOT NULL DEFAULT 'owner', created_by TEXT NOT NULL DEFAULT '나',
       inbox_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
    q("CREATE INDEX IF NOT EXISTS txns_day ON txns(day)");
    q(`CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, channel TEXT NOT NULL, sender TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
       category TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0, draft_txn INTEGER, draft_event INTEGER)`);
    q("CREATE TABLE IF NOT EXISTS profile(k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    // 기존 허브(chattttt)에서 복사해 온 글 보관함(읽기 전용). place = 기존 허브의 channel 값(general · room:<id> · dm:<a>,<b>)
    q(`CREATE TABLE IF NOT EXISTS legacy_msgs(src_id INTEGER PRIMARY KEY, place TEXT NOT NULL, place_type TEXT NOT NULL, place_name TEXT NOT NULL, author_key TEXT NOT NULL,
       author_name TEXT NOT NULL, text TEXT NOT NULL, reply_src INTEGER, ts INTEGER NOT NULL, imported_at INTEGER NOT NULL)`);
    q("CREATE INDEX IF NOT EXISTS legacy_place ON legacy_msgs(place, src_id)");
    parityMigrate(this);
    hosted.migrateHosted(this);
    this.meta("schema", SCHEMA);
  }
  meta(k, v) {
    if (v === undefined) return this.sql.exec("SELECT v FROM meta WHERE k = ?", k).toArray()[0]?.v ?? null;
    if (v === null) this.sql.exec("DELETE FROM meta WHERE k = ?", k);
    else this.sql.exec("INSERT INTO meta(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, String(v));
  }
  tx(fn) { return this.ctx.storage.transactionSync(fn); }
  today() { return kstDay(Date.now()); }
  ownerName() { return this.meta("name") || "나"; }

  seed(demo, name) {
    const now = Date.now(), today = this.today();
    for (const t of TOPIC_KEYS) this.sql.exec("INSERT OR REPLACE INTO topic_rules(topic,on_) VALUES(?,?)", t, TOPICS[t].on ? 1 : 0);
    if (!demo) {
      this.sql.exec("INSERT OR REPLACE INTO profile(k,v) VALUES('name',?)", name || "");
      this.sql.exec("INSERT INTO accounts(name,type,opening,created_at) VALUES('현금','cash',0,?)", now);
      this.meta("demo", 0);
      return;
    }
    for (const [k, v] of Object.entries(SEED_PROFILE)) this.sql.exec("INSERT OR REPLACE INTO profile(k,v) VALUES(?,?)", k, v);
    const accIds = SEED_ACCOUNTS.map(a => this.sql.exec("INSERT INTO accounts(name,type,opening,created_at) VALUES(?,?,?,?) RETURNING id", a.name, a.type, a.opening, now).one().id);
    for (const t of seedTxns(today, addDays)) this.sql.exec("INSERT INTO txns(day,kind,amount,account_id,to_account_id,category,memo,status,source,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'posted','seed','테스트 데이터',?,?)",
      t.day, t.kind, t.amount, accIds[t.account], t.to != null ? accIds[t.to] : null, t.category, t.memo, now, now);
    for (const e of seedEvents(today, addDays)) this.sql.exec("INSERT INTO events(title,day,time,end_time,location,remind_min,category,source,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'seed','테스트 데이터',?,?)",
      e.title, e.day, e.time, e.endTime || null, e.location || "", e.remindMin ?? null, guessEventCat(e.title, e.location), now, now);
    for (const i of seedInbox(now, today, addDays)) this.sql.exec("INSERT INTO inbox(ts,channel,sender,subject,body,category) VALUES(?,?,?,?,?,?)", i.ts, i.channel, i.sender, i.subject, i.body, classify(i));
    for (const a of [...SEED_AGENTS, { name: "보안 지킴이", kind: "security" }]) {
      const id = this.sql.exec("INSERT INTO agents(name,kind,status,created_at) VALUES(?,?,'active',?) RETURNING id", a.name, a.kind, now).one().id; // 권한 없음
      for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", id, c);
    }
    this.sql.exec("INSERT INTO messages(channel,author,text,ts) VALUES('general','system',?,?)", "체험 데이터입니다. 에이전트는 허락된 채널에만 글을 쓸 수 있고, 보안 관련 글은 보안·알림 채널에만 올라갑니다.", now);
    this.meta("demo", 1);
  }
  init(userId, name, demo) {
    if (this.meta("user")) return false; // 한 번만
    this.tx(() => { this.meta("user", userId); this.meta("name", name || "나"); this.meta("sim_n", 0); this.seed(!!demo, name); this.audit(SYSTEM, "account.create", { detail: demo ? "가입 · 체험 데이터로 시작" : "가입 · 빈 상태로 시작" }); this.seedTrial(); });
    return true;
  }
  /** 체험 비서 2명(키 없이 Workers AI)을 일반 채널과 '체험 방'에 넣는다. 권한은 모두 꺼짐 */
  seedTrial() {
    if (!hosted.trialAvailable(this.env)) return;
    const made = hosted.createTrialAgents(this);
    for (const a of made) for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT OR IGNORE INTO speak(agent_id,channel) VALUES(?,?)", a.id, c);
    seedRoom(this, "체험 방", made);
    this.sql.exec("INSERT INTO messages(channel,author,text,ts) VALUES('general','system',?,?)", `체험 비서 ${made.map(a => a.name).join("·")}가 들어와 있어요. 키 없이 바로 말을 걸거나 토론을 열어 보세요(하루 사용량이 작아요). 내 AI 비서는 에이전트 → 에이전트 추가에서 연결해요.`, Date.now());
    this.audit(SYSTEM, "agent.trial", { detail: `체험 비서 ${made.map(a => a.name).join(", ")} 추가 · 권한은 모두 꺼짐` });
  }
  resetData(demo) {
    this.tx(() => {
      for (const t of ["agents", "grants", "speak", "topic_rules", "audit", "tasks", "messages", "events", "accounts", "txns", "inbox", "profile", "legacy_msgs", "hosted_agents", "hosted_usage", "hosted_jobs"]) this.sql.exec(`DELETE FROM ${t}`);
      this.sql.exec("DELETE FROM sqlite_sequence WHERE name IN ('agents','audit','tasks','messages','events','accounts','txns','inbox')");
      parityReset(this); // 기존 허브 기능 영역 표
      this.seed(demo, this.ownerName());
      this.seedTrial();
      this.audit(OWNER, "data.reset", { detail: demo ? "체험 데이터로 되돌림 (기록도 새로 시작)" : "모두 비움 (기록도 새로 시작)" });
    });
  }

  // ---------- 기록 (추가만) ----------
  audit(actor, action, { area = null, target = null, result = "ok", detail = "", before = undefined, after = undefined, approvedBy = null } = {}) {
    const js = (v) => v === undefined ? null : JSON.stringify(v).slice(0, 4000);
    this.sql.exec("INSERT INTO audit(ts,actor,actor_id,actor_name,action,area,target,result,detail,before_json,after_json,approved_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      Date.now(), actor.type, actor.id ?? null, actor.name, action, area, target == null ? null : String(target), result, String(detail).slice(0, 300), js(before), js(after), approvedBy);
    if (actor.type !== "owner") notifyOwner(this, action.split(".")[0]); // 실시간(#26): 에이전트·앱이 바꾼 것만 주인 화면에
  }
  pruneAudit() { // 1년 지난 기록은 지운다 (개인정보 처리방침의 보관 기간)
    const last = +this.meta("audit_pruned") || 0;
    if (Date.now() - last < 86400000) return;
    this.sql.exec("DELETE FROM audit WHERE ts < ?", Date.now() - AUDIT_KEEP_MS);
    this.meta("audit_pruned", Date.now());
  }
  listAudit(q) {
    const where = [], args = [];
    if (["owner", "agent", "system"].includes(q.get("actor"))) { where.push("actor = ?"); args.push(q.get("actor")); }
    const aid = intId(q.get("agent")); if (aid) { where.push("actor_id = ? AND actor = 'agent'"); args.push(aid); }
    if (q.get("result") === "denied" || q.get("result") === "ok") { where.push("result = ?"); args.push(q.get("result")); }
    if (validArea(q.get("area"))) { where.push("area = ?"); args.push(q.get("area")); }
    if (q.get("action")) { where.push("action LIKE ?"); args.push(String(q.get("action")).replace(/[%_]/g, "") + "%"); }
    if (q.get("changes") === "1") where.push("(before_json IS NOT NULL OR after_json IS NOT NULL)"); // 바뀐 것(전/후)이 있는 쓰기 동작만
    const before = intId(q.get("before")); if (before) { where.push("id < ?"); args.push(before); }
    const limit = Math.min(200, intId(q.get("limit")) || 100);
    return this.sql.exec(`SELECT * FROM audit ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`, ...args, limit).toArray()
      .map(r => ({ id: r.id, ts: r.ts, actor: r.actor, actorId: r.actor_id, actorName: r.actor_name, action: r.action, area: r.area, areaName: r.area ? AREAS[r.area]?.name : null, target: r.target, result: r.result, detail: r.detail,
        ...(r.before_json != null || r.after_json != null ? { before: parseJ(r.before_json), after: parseJ(r.after_json) } : {}), ...(r.approved_by ? { approvedBy: r.approved_by } : {}) }));
  }

  // ---------- 틀리면 잠금 ----------
  lockedFor(key) { const r = this.sql.exec("SELECT locked_until FROM fails WHERE key = ?", key).toArray()[0]; const left = r ? r.locked_until - Date.now() : 0; return left > 0 ? Math.ceil(left / 1000) : 0; }
  hit(key, max, windowMs, lockMs) {
    const now = Date.now(), r = this.sql.exec("SELECT n, first_at FROM fails WHERE key = ?", key).toArray()[0];
    let n = 1, first = now;
    if (r && now - r.first_at < windowMs) { n = r.n + 1; first = r.first_at; }
    const locked = n >= max ? now + lockMs : 0;
    this.sql.exec("INSERT INTO fails(key,n,first_at,locked_until) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n, first_at=excluded.first_at, locked_until=excluded.locked_until", key, locked ? 0 : n, locked ? now : first, locked);
  }

  // ---------- 에이전트 (에이전트) ----------
  agentRow(id) { return this.sql.exec("SELECT * FROM agents WHERE id = ?", id).toArray()[0] || null; }
  grantsOf(id) { return this.sql.exec("SELECT area, mode, granted_at FROM grants WHERE agent_id = ? ORDER BY area, mode", id).toArray().map(g => ({ area: g.area, mode: g.mode, grantedAt: g.granted_at })); }
  hasGrant(id, area, mode) { return !!this.sql.exec("SELECT 1 FROM grants WHERE agent_id = ? AND area = ? AND mode = ?", id, area, mode).toArray()[0]; }
  speakOf(id) { return this.sql.exec("SELECT channel FROM speak WHERE agent_id = ?", id).toArray().map(r => r.channel).filter(validChannel); }
  canSpeak(id, ch) { return !!this.sql.exec("SELECT 1 FROM speak WHERE agent_id = ? AND channel = ?", id, ch).toArray()[0]; }
  topicOn(t) { const r = this.sql.exec("SELECT on_ FROM topic_rules WHERE topic = ?", t).toArray()[0]; return TOPICS[t].locked ? true : r ? !!r.on_ : TOPICS[t].on; }
  shapeAgent(r) {
    const k = kindInfo(r.kind);
    const tasks = this.sql.exec("SELECT COUNT(*) AS n, SUM(status = 'queued') AS q FROM tasks WHERE agent_id = ?", r.id).one();
    const blocked = this.sql.exec("SELECT COUNT(*) AS n FROM audit WHERE actor = 'agent' AND actor_id = ? AND action = 'message.blocked' AND ts > ?", r.id, Date.now() - 86400000).one().n;
    return { id: r.id, name: r.name, kind: r.kind, kindName: k.name, desc: k.desc, external: r.kind === "external" || r.kind === "hosted", hosted: r.kind === "hosted" ? hosted.shapeHosted(this, hosted.hostedRow(this, r.id)) : null, handles: k.handles, examples: k.handles.flatMap(a => EXAMPLES[a] || []),
      status: r.status, statusName: STATUS_NAME[r.status], grants: this.grantsOf(r.id), speak: this.speakOf(r.id), createdAt: r.created_at, lastActive: r.last_active, endedAt: r.ended_at,
      connectExpires: r.status === "pending" ? r.connect_expires : null, replaces: r.replaces, replacedBy: r.replaced_by, taskCount: tasks.n, queued: tasks.q || 0, blocked24h: blocked,
      hook: r.hook_url ? { host: (() => { try { return new URL(r.hook_url).host; } catch { return "?"; } })(), lastStatus: r.hook_status, lastAt: r.hook_at, hasSecret: !!r.hook_secret } : null,
      codeInUrlAt: +this.meta(`urlcode:${r.id}`) || null, codeInUrlUntil: this.env.URL_SECRET_UNTIL || URL_SECRET_UNTIL };
  }
  listAgents() { return this.sql.exec("SELECT * FROM agents ORDER BY CASE status WHEN 'disconnected' THEN 1 ELSE 0 END, id").toArray().map(r => this.shapeAgent(r)); }
  needAgent(id, { live = false } = {}) {
    const r = this.agentRow(intId(id) || 0);
    if (!r) throw notFound("없는 에이전트예요");
    if (live && r.status === "disconnected") throw new HttpError(409, "연결이 해제된 에이전트예요");
    return r;
  }
  agentName(name, fallback) { const n = oneLine(name, 30).replace(/^@+/, ""); return n || fallback; }
  addFakeAgent(b) {
    if (!validKind(b.kind)) throw bad(`종류는 ${Object.keys(TEMPLATES).join(" · ")} 중 하나예요`);
    return this.tx(() => {
      const r = this.sql.exec("INSERT INTO agents(name,kind,status,created_at) VALUES(?,?,'active',?) RETURNING *", this.agentName(b.name, TEMPLATES[b.kind].name), b.kind, Date.now()).one();
      for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", r.id, c);
      this.audit(OWNER, "agent.add", { target: r.id, detail: `${r.name} (${TEMPLATES[r.kind].name}, 체험용) 추가 · 권한은 모두 꺼짐` });
      return { agent: this.shapeAgent(r) };
    });
  }
  // ----- 간편 연결: 8자리 코드 + 안내문. 에이전트가 코드로 직접 자기 코드(토큰)를 받는다 (사람이 비밀값을 옮기지 않음) -----
  newCode() { const b = crypto.getRandomValues(new Uint8Array(8)); return [...b].map(x => CODE_ABC[x % 32]).join(""); }
  async registerCode(hash, expires) {
    const r = await this.env.AUTH.get(this.env.AUTH.idFromName("auth")).fetch(new Request("https://atrium.internal/internal/connect/register", { method: "POST", headers: { "x-atrium-internal": "1", "content-type": "application/json" }, body: JSON.stringify({ hash, userId: this.meta("user"), expires }) }));
    if (!r.ok) throw new HttpError(500, "연결 코드를 만들지 못했어요");
  }
  instructions(name, code, origin, expires) {
    const pretty = `${code.slice(0, 4)}-${code.slice(4)}`;
    const min = Math.round((expires - Date.now()) / 60000);
    return `너는 지금부터 ${this.ownerName()}의 Atrium 에 연결되는 에이전트 "${name}" 이야.
1) 연결 (${min}분 안에, 한 번만): POST ${origin}/api/connect 본문 {"code":"${pretty}"}
   응답의 code 가 너의 에이전트 코드야. 비밀이니 주소·글·기록 어디에도 쓰지 말고 너만 보관해.
2) 할 일 확인: 5분마다 GET ${origin}/api/pending, 헤더 X-Entry-Code: <에이전트 코드>. 빈 목록이면 할 일 없음(정상). 에이전트 코드는 항상 헤더로만 보내(주소에 넣지 마).
3) 답하기: POST ${origin}/api/messages 헤더 X-Entry-Code, 본문 {"replyTo": <받은 id>, "text": "답"}
4) 바로 깨우기(선택): 웹훅을 받을 수 있으면 POST ${origin}/api/webhook {"url":"https://…"} — 할 일이 생기면 내용 없이 깨우기만 와.
5) 규칙은 서버가 강제해: 허락받은 채널에만 말할 수 있고, 보안 이야기는 security(보안)·alerts(알림)에서만, 같은 말은 한 번만, ${this.ownerName()}이(가) 다른 에이전트를 부른 글이나 이미 다른 에이전트가 맡은 글에는 답할 수 없어. 비밀번호·키·토큰·카드·주민번호는 절대 올리지 마(올라가지도 않아).
6) 지금 규칙과 권한은 GET ${origin}/api/rules 로 확인해.
7) MCP 를 쓸 수 있으면(코딩 에이전트 등): 서버 ${origin}/mcp (Streamable HTTP), 헤더 Authorization: Bearer <에이전트 코드>. 코드는 환경변수에 넣어 설정에서 불러 써.`;
  }
  async startConnect(b, origin, existing = null) {
    const name = this.agentName(b.name, "새 에이전트");
    const code = this.newCode(), hash = await sha256hex("connect:" + code), expires = Date.now() + CONNECT_MS;
    const r = this.tx(() => {
      let row;
      if (existing) {
        this.sql.exec("UPDATE agents SET connect_hash = ?, connect_expires = ? WHERE id = ?", hash, expires, existing.id);
        row = this.agentRow(existing.id);
      } else {
        row = this.sql.exec("INSERT INTO agents(name,kind,status,connect_hash,connect_expires,created_at) VALUES(?,'external','pending',?,?,?) RETURNING *", name, hash, expires, Date.now()).one();
        for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", row.id, c);
      }
      this.audit(OWNER, "agent.connect_code", { target: row.id, detail: `${row.name} 연결 코드 만듦 (15분)` });
      return row;
    });
    await this.registerCode(hash, expires);
    return { agent: this.shapeAgent(this.agentRow(r.id)), code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: expires, instructions: this.instructions(r.name, code, origin, expires) };
  }
  async finishConnect(b) {
    const r = this.sql.exec("SELECT * FROM agents WHERE connect_hash = ? AND status = 'pending'", String(b.hash || "")).toArray()[0];
    if (!r || r.connect_expires < Date.now()) throw new HttpError(404, "없거나 시간이 지난 연결 코드예요. 새 코드를 받아 주세요");
    const token = `agt_${this.meta("user")}_${randomToken("", 32)}`, th = await sha256hex(token);
    const reqName = this.agentName(b.name, "");
    this.tx(() => {
      this.sql.exec("UPDATE agents SET status = 'active', token_hash = ?, connect_hash = NULL, connect_expires = NULL, last_active = ?, name = ? WHERE id = ?", th, Date.now(), r.name === "새 에이전트" && reqName ? reqName : r.name, r.id);
      this.audit({ type: "agent", id: r.id, name: r.name }, "agent.connect", { target: r.id, detail: `${r.name} 연결됨 · 권한은 모두 꺼짐` });
    });
    if (b.origin) this.meta("origin", b.origin);
    const a = this.agentRow(r.id);
    return { ok: true, code: token, name: a.name, note: "이 code 가 너의 에이전트 코드야. 비밀로 보관하고 모든 요청에 X-Entry-Code 헤더(또는 ?k=)로 붙여.", rules: this.rulesFor(a), howTo: HOW_TO };
  }
  rulesFor(a) {
    return { you: { id: a.id, name: a.name, status: a.status }, owner: this.ownerName(),
      speak: this.speakOf(a.id).map(c => ({ channel: c, name: CHANNELS[c].name })),
      topics: TOPIC_KEYS.filter(t => this.topicOn(t)).map(t => ({ topic: TOPICS[t].name, onlyIn: TOPICS[t].channels })),
      grants: this.grantsOf(a.id).map(g => `${g.area}.${g.mode}`),
      limits: { maxChars: 2000, minGapMs: SAY_GAP_MS, duplicateWindowMin: DUP_SIMILAR_MS / 60000 },
      rules: ["허락받은 채널에만 말해요(서버가 막아요)", "보안 이야기는 security·alerts 에서만", "같은 내용은 한 번만(다른 에이전트가 이미 말했으면 막혀요)",
        "주인이 다른 에이전트를 @로 부른 글, 다른 에이전트가 먼저 맡은 글에는 답할 수 없어요", "비밀번호·키·토큰·카드·주민번호는 못 올려요", "볼 수 있는 정보는 grants 에 있는 것뿐이에요"] };
  }
  editAgent(id, b) {
    const r = this.needAgent(id, { live: true });
    if (b.name != null) {
      const name = this.agentName(b.name, ""); if (!name) throw bad("이름을 적어 주세요");
      this.sql.exec("UPDATE agents SET name = ? WHERE id = ?", name, r.id);
      this.audit(OWNER, "agent.rename", { target: r.id, detail: `${r.name} → ${name}` });
    }
    if (b.status != null) {
      if (!["active", "paused"].includes(b.status) || r.status === "pending") throw bad("status 는 active(연결) · paused(일시정지)예요. 연결 해제는 DELETE");
      if (b.status !== r.status) {
        this.sql.exec("UPDATE agents SET status = ? WHERE id = ?", b.status, r.id);
        this.audit(OWNER, b.status === "paused" ? "agent.pause" : "agent.resume", { target: r.id, detail: b.status === "paused" ? `${r.name} 일시정지 (권한은 남지만 접근·말하기 모두 거부)` : `${r.name} 다시 연결` });
      }
    }
    return this.shapeAgent(this.agentRow(r.id));
  }
  disconnect(id, why = "연결 해제") {
    const r = this.needAgent(id, { live: true });
    return this.tx(() => {
      const n = this.sql.exec("SELECT COUNT(*) AS n FROM grants WHERE agent_id = ?", r.id).one().n;
      this.sql.exec("DELETE FROM grants WHERE agent_id = ?", r.id);
      this.sql.exec("DELETE FROM speak WHERE agent_id = ?", r.id);
      this.sql.exec("UPDATE tasks SET status = 'error', answer = '연결이 해제돼서 못 했어요' WHERE agent_id = ? AND status = 'queued'", r.id);
      this.sql.exec("UPDATE agents SET status = 'disconnected', token_hash = NULL, connect_hash = NULL, hook_url = NULL, hook_secret = NULL, ended_at = ? WHERE id = ?", Date.now(), r.id);
      this.sql.exec("DELETE FROM hosted_agents WHERE agent_id = ?", r.id); // 호스트형: 키 암호문 즉시 삭제
      this.audit(OWNER, "agent.disconnect", { target: r.id, detail: `${r.name} ${why} · 권한 ${n}개 철회 · 코드·웹훅 폐기` });
      return this.shapeAgent(this.agentRow(r.id));
    });
  }
  replaceAgent(id, b) {
    const old = this.needAgent(id, { live: true });
    const kind = b.kind == null || b.kind === "" ? (old.kind === "external" ? "general" : old.kind) : b.kind;
    if (!validKind(kind)) throw bad("체험용 종류로만 바꿀 수 있어요. 다른 진짜 에이전트로 바꾸려면 연결 해제 뒤 새로 연결해 주세요");
    const keep = b.keepGrants === true;
    return this.tx(() => {
      const grants = keep ? this.grantsOf(old.id) : [], speak = keep ? this.speakOf(old.id) : DEFAULT_SPEAK, now = Date.now();
      const r = this.sql.exec("INSERT INTO agents(name,kind,status,replaces,created_at) VALUES(?,?,'active',?,?) RETURNING *", this.agentName(b.name || old.name, old.name), kind, old.id, now).one();
      for (const g of grants) this.sql.exec("INSERT INTO grants(agent_id,area,mode,granted_at) VALUES(?,?,?,?)", r.id, g.area, g.mode, now);
      for (const c of speak) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", r.id, c);
      this.disconnect(old.id, `→ ${r.name}(으)로 교체`);
      this.sql.exec("UPDATE agents SET replaced_by = ? WHERE id = ?", r.id, old.id);
      this.audit(OWNER, "agent.replace", { target: r.id, detail: `${old.name} → ${r.name} (${TEMPLATES[kind].name}) · ${keep ? `권한 ${grants.length}개·말하는 곳 넘김` : "권한은 넘기지 않음(모두 꺼짐)"}` });
      return { agent: this.shapeAgent(this.agentRow(r.id)) };
    });
  }
  setGrant(id, area, mode, on) {
    const r = this.needAgent(id, { live: true });
    if (!validArea(area) || !validMode(mode)) throw bad(`area 는 ${AREA_KEYS.join("·")}, mode 는 ${MODE_KEYS.join("·")}`);
    const had = this.hasGrant(r.id, area, mode);
    if (on && !had) this.sql.exec("INSERT INTO grants(agent_id,area,mode,granted_at) VALUES(?,?,?,?)", r.id, area, mode, Date.now());
    if (!on && had) this.sql.exec("DELETE FROM grants WHERE agent_id = ? AND area = ? AND mode = ?", r.id, area, mode);
    if (on !== had) this.audit(OWNER, on ? "grant.on" : "grant.off", { area, target: r.id, detail: `${r.name}: ${permName(area, mode)} ${on ? "허용" : "철회"}` });
    return this.shapeAgent(this.agentRow(r.id));
  }
  setSpeak(id, ch, on) {
    const r = this.needAgent(id, { live: true });
    if (!validChannel(ch)) throw bad(`channel 은 ${CHANNEL_KEYS.join("·")} 중 하나예요`);
    const had = this.canSpeak(r.id, ch);
    if (on && !had) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", r.id, ch);
    if (!on && had) this.sql.exec("DELETE FROM speak WHERE agent_id = ? AND channel = ?", r.id, ch);
    if (on !== had) this.audit(OWNER, on ? "speak.on" : "speak.off", { target: r.id, detail: `${r.name}: ${chName(ch)}에서 말하기 ${on ? "허용" : "막음"}` });
    return this.shapeAgent(this.agentRow(r.id));
  }
  setTopic(t, on) {
    if (!TOPICS[t]) throw bad(`topic 은 ${TOPIC_KEYS.join("·")} 중 하나예요`);
    if (TOPICS[t].locked && !on) throw new HttpError(409, "보안 규칙은 끌 수 없어요. 보안 이야기는 항상 보안·알림 채널에서만 해요");
    this.sql.exec("INSERT OR REPLACE INTO topic_rules(topic,on_) VALUES(?,?)", t, on ? 1 : 0);
    this.audit(OWNER, on ? "topic.on" : "topic.off", { detail: `${TOPICS[t].name} 이야기는 ${TOPICS[t].channels.map(chName).join("·")}에서만: ${on ? "켬" : "끔"}` });
    return this.topicsState();
  }
  topicsState() { return TOPIC_KEYS.map(t => ({ key: t, name: TOPICS[t].name, channels: TOPICS[t].channels, on: this.topicOn(t), locked: !!TOPICS[t].locked })); }
  revokeAll(id = null) {
    const rows = id ? [this.needAgent(id)] : this.sql.exec("SELECT * FROM agents WHERE status != 'disconnected'").toArray();
    return this.tx(() => {
      let total = 0;
      for (const r of rows) {
        const n = this.sql.exec("SELECT COUNT(*) AS n FROM grants WHERE agent_id = ?", r.id).one().n;
        if (!n) continue;
        this.sql.exec("DELETE FROM grants WHERE agent_id = ?", r.id); total += n;
        this.audit(OWNER, "grant.revoke_all", { target: r.id, detail: `${r.name}: 권한 ${n}개 모두 철회` });
      }
      return total;
    });
  }

  /** 모든 에이전트 데이터 접근의 관문. 매번 저장소에서 상태·권한을 다시 읽는다(철회는 즉시 적용) */
  guard(agent, area, mode, what = "") {
    const fresh = this.agentRow(agent.id);
    const reason = !fresh || fresh.status === "disconnected" || fresh.status === "pending" ? "disconnected" : fresh.status === "paused" ? "paused" : null;
    const ok = !reason && this.hasGrant(agent.id, area, mode);
    this.audit({ type: "agent", id: agent.id, name: fresh?.name || agent.name }, `${area}.${mode}`, { area, result: ok ? "ok" : "denied", detail: what || permName(area, mode) });
    if (ok) this.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), agent.id);
    if (!ok) throw new PermissionDenied(area, mode, reason);
  }
  /** 에이전트가 쓸 수 있는 함수들. 데이터를 읽기 전에 guard 를 먼저 지난다 */
  toolsFor(agent) {
    const actor = { type: "agent", id: agent.id, name: agent.name };
    return {
      listEvents: async (from, to) => { this.guard(agent, "schedule", "read", `일정 보기 ${from}~${to}`); return this.listEvents(from, to); },
      addEvent: async (e) => { this.guard(agent, "schedule", "write", `일정 넣기: ${oneLine(e.title, 40)}`); const x = this.addEvent(actor, e); // 앱 안 체험 비서: 주인이 맡긴 말로 바로 넣음(그 말이 승인)
        if (!x.duplicate) this.audit(actor, "events.create", { area: "schedule", target: x.event.id, detail: `${x.event.when} ${x.event.title}`, before: null, after: eventSnap(x.event), approvedBy: "주인이 맡긴 일" }); return x; },
      proposeEvent: async (e) => { this.guard(agent, "schedule", "write", `일정 추가 제안: ${oneLine(e.title, 40)}`); return this.proposeEvent(agent, e); },
      moneySummary: async () => { this.guard(agent, "money", "read", "이번 달 요약 보기"); return this.moneySummary(); },
      addTxnDraft: async (t) => { this.guard(agent, "money", "write", `장부 초안: ${oneLine(t.memo, 40)}`); return this.addTxn(actor, t, { status: "draft" }); },
      inboxSummary: async () => { this.guard(agent, "inbox", "read", "안 읽은 알림 요약 보기"); return this.inboxSummary(); },
      markInboxRead: async () => { this.guard(agent, "inbox", "write", "알림 읽음 처리"); return this.markAllRead(actor); },
      readProfile: async () => { this.guard(agent, "personal", "read", "개인정보 보기"); return this.profile(); },
      writeProfile: async (b) => { this.guard(agent, "personal", "write", "개인정보 고치기"); return this.setProfile(actor, b); },
      securityCheck: async () => { const { grantList, ...n } = this.securityCheck(); return n; }, // 에이전트에게는 숫자만 — 다른 에이전트 이름·권한 목록(grantList)은 주인 화면 전용 (점검 이슈 #36)
      say: async (channel, t) => { try { const r = this.say(actor, { channel, text: t }); return { ok: true, duplicate: !!r.duplicate }; } catch (e) { if (e instanceof HttpError) return { ok: false, error: e.message }; throw e; } },
    };
  }
  securityCheck() {
    const since = Date.now() - 86400000;
    const grants = this.sql.exec("SELECT a.name, g.area, g.mode FROM grants g JOIN agents a ON a.id = g.agent_id WHERE a.status != 'disconnected'").toArray();
    return { denied24h: this.sql.exec("SELECT COUNT(*) AS n FROM audit WHERE result = 'denied' AND action != 'message.blocked' AND ts > ?", since).one().n,
      blocked24h: this.sql.exec("SELECT COUNT(*) AS n FROM audit WHERE action = 'message.blocked' AND ts > ?", since).one().n,
      grants: grants.length, grantList: grants.slice(0, 4).map(g => `${g.name} ${permName(g.area, g.mode)}`).join(", ") + (grants.length > 4 ? " …" : ""),
      agents: this.sql.exec("SELECT COUNT(*) AS n FROM agents WHERE status IN ('active','paused')").one().n };
  }

  // ---------- 맡긴 일 ----------
  async runTask(id, b) {
    const r = this.needAgent(id, { live: true });
    if (r.status === "paused") throw new HttpError(409, "일시정지한 에이전트예요. 다시 연결하면 맡길 수 있어요");
    if (r.status === "pending") throw new HttpError(409, "아직 연결 중인 에이전트예요. 에이전트가 연결 코드를 쓰면 맡길 수 있어요");
    const t = text(b.text, 1000); if (!t) throw bad("맡길 일을 적어 주세요");
    if (r.kind === "external" || r.kind === "hosted") { // 진짜 에이전트: 줄을 세우고 깨운다. 에이전트가 /api/pending 으로 가져가 답한다
      const row = this.sql.exec("INSERT INTO tasks(agent_id,text,status,created_at) VALUES(?,?,'queued',?) RETURNING *", r.id, t, Date.now()).one();
      this.audit(OWNER, "task.queue", { target: r.id, detail: `${r.name}에게 맡김` });
      this.wake(r.id, "task");
      return this.shapeTask(row);
    }
    const agent = { id: r.id, name: r.name, kind: r.kind };
    let res;
    try { res = await respond(agent, t, this.toolsFor(agent), { today: this.today(), now: Date.now(), addDays }); }
    catch (e) { if (e instanceof HttpError) res = { status: "error", answer: e.message }; else throw e; }
    const row = this.sql.exec("INSERT INTO tasks(agent_id,text,status,answer,need_area,need_mode,created_at,answered_at) VALUES(?,?,?,?,?,?,?,?) RETURNING *",
      r.id, t, res.status, res.answer, res.needs?.area || null, res.needs?.mode || null, Date.now(), Date.now()).one();
    this.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), r.id);
    return this.shapeTask(row);
  }
  answerTask(agent, taskId, answer) {
    const t = this.sql.exec("SELECT * FROM tasks WHERE id = ? AND agent_id = ?", intId(taskId) || 0, agent.id).toArray()[0];
    if (!t) throw notFound("나에게 맡겨진 일이 아니에요");
    if (t.status !== "queued") return { duplicate: true, task: this.shapeTask(t) }; // 이미 답한 일: 다시 답하지 않음
    const a = text(answer, 4000); if (!a) throw bad("답을 적어 주세요");
    const sec = secretsIn(a);
    if (sec.length) { this.audit({ type: "agent", id: agent.id, name: agent.name }, "message.blocked", { result: "denied", detail: `일 답변에 비밀값(${sec.join(", ")})` }); throw new HttpError(422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 받지 않았어요. 값은 빼고 위치만 적어 주세요`, { blocked: "secret" }); }
    this.sql.exec("UPDATE tasks SET status = 'done', answer = ?, answered_at = ? WHERE id = ?", a, Date.now(), t.id);
    this.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), agent.id);
    this.audit({ type: "agent", id: agent.id, name: agent.name }, "task.answer", { target: t.id, detail: "맡긴 일에 답함" });
    return { task: this.shapeTask(this.sql.exec("SELECT * FROM tasks WHERE id = ?", t.id).one()) };
  }
  shapeTask(t) {
    const a = this.agentRow(t.agent_id);
    return { id: t.id, agentId: t.agent_id, agentName: a?.name || "?", text: t.text, status: t.status, answer: t.answer,
      needs: t.need_area ? { area: t.need_area, mode: t.need_mode, name: permName(t.need_area, t.need_mode) } : null, createdAt: t.created_at, answeredAt: t.answered_at };
  }
  listTasks(agentId, limit = 50) {
    const rows = agentId ? this.sql.exec("SELECT * FROM tasks WHERE agent_id = ? ORDER BY id DESC LIMIT ?", agentId, limit).toArray()
      : this.sql.exec("SELECT * FROM tasks ORDER BY id DESC LIMIT ?", limit).toArray();
    return rows.map(t => this.shapeTask(t));
  }

  // ---------- 대화 · 말하는 곳 규칙 ----------
  shapeMsg(m) {
    const a = m.agent_id ? this.agentRow(m.agent_id) : null;
    let to = []; try { to = JSON.parse(m.to_json || "[]"); } catch {}
    const p = m.reply_to ? this.sql.exec("SELECT id, author, agent_id, text FROM messages WHERE id = ?", m.reply_to).toArray()[0] : null;
    const pName = p ? (p.author === "owner" ? this.ownerName() : p.author === "system" ? "앱" : this.agentRow(p.agent_id)?.name || "?") : null;
    return { id: m.id, channel: m.channel, author: m.author, agentId: m.agent_id, name: m.author === "owner" ? this.ownerName() : m.author === "system" ? "Atrium" : a?.name || "?",
      text: m.text, ts: m.ts, to: to.map(x => x === "all" ? "모두" : this.agentRow(x)?.name || "?"),
      replyTo: m.reply_to, reply: p ? { id: p.id, name: pName, text: p.text.slice(0, 80) } : null };
  }
  listMessages(ch, before = null, limit = 60) {
    const rows = before ? this.sql.exec("SELECT * FROM messages WHERE channel = ? AND id < ? ORDER BY id DESC LIMIT ?", ch, before, limit).toArray()
      : this.sql.exec("SELECT * FROM messages WHERE channel = ? ORDER BY id DESC LIMIT ?", ch, limit).toArray();
    return rows.reverse().map(m => this.shapeMsg(m));
  }
  channelsState() {
    const agents = this.sql.exec("SELECT * FROM agents WHERE status IN ('active','paused')").toArray();
    return CHANNEL_KEYS.map(k => {
      const last = this.sql.exec("SELECT MAX(id) AS id, MAX(ts) AS ts FROM messages WHERE channel = ?", k).one();
      const read = +this.meta("read:" + k) || 0;
      const unread = this.sql.exec("SELECT COUNT(*) AS n FROM messages WHERE channel = ? AND id > ? AND author != 'owner'", k, read).one().n;
      return { key: k, ...CHANNELS[k], unread, lastAt: last.ts || null, speakers: agents.filter(a => this.canSpeak(a.id, k)).map(a => ({ id: a.id, name: a.name })),
        onlyTopics: TOPIC_KEYS.filter(t => this.topicOn(t) && TOPICS[t].channels.includes(k)).map(t => TOPICS[t].name) };
    });
  }
  mentionsIn(t) { // "@큐 확인해줘" → [agentId], "@모두" → ["all"]
    const out = [];
    const agents = this.sql.exec("SELECT id, name FROM agents WHERE status IN ('active','paused')").toArray();
    for (const m of String(t).matchAll(/@([\p{L}\p{N}_.-]+)/gu)) {
      const w = m[1].toLowerCase();
      if (["all", "모두", "전체"].includes(w)) { out.push("all"); continue; }
      const a = agents.find(x => x.name.toLowerCase().replace(/\s+/g, "") === w || x.name.toLowerCase().startsWith(w));
      if (a && !out.includes(a.id)) out.push(a.id);
    }
    return out;
  }
  blocked(actor, why, detail, status, msg, extra) {
    this.audit(actor, "message.blocked", { result: "denied", detail: `${why}: ${detail}` });
    throw new HttpError(status, msg, { blocked: why, ...extra });
  }
  /** 말하기 — 사람과 에이전트 모두. 에이전트에게는 규칙을 서버가 강제한다 */
  say(actor, b) {
    const t = text(b.text, 2000);
    if (!t) throw bad("text(보낼 글)가 필요해요");
    let ch = b.channel ?? b.room ?? null, parent = null;
    const rt = b.replyTo ?? b.reply_to;
    if (rt != null && rt !== "") {
      const tm = /^task-(\d+)$/.exec(String(rt));
      if (tm) { if (actor.type !== "agent") throw bad("일 답변은 에이전트만 해요"); return this.answerTask(actor, tm[1], t); }
      parent = this.sql.exec("SELECT * FROM messages WHERE id = ?", intId(rt) || 0).toArray()[0];
      if (!parent) throw notFound("답할 글이 없어요");
      if (actor.type === "agent" && !this.canSpeak(actor.id, parent.channel)) throw new HttpError(403, "볼 수 없는 채널의 글이에요");
      ch = ch || parent.channel; // 보안 이야기처럼 다른 채널에서 답해야 하면 channel 을 같이 보낸다
    }
    ch = ch || "general";
    if (!validChannel(ch)) throw bad(`channel 은 ${CHANNEL_KEYS.join(" · ")} 중 하나예요`);
    // 1) 비밀값 (모두)
    const sec = secretsIn(t);
    if (sec.length) this.blocked(actor, "secret", `${sec.join(", ")} → ${chName(ch)}`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 올리지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`);
    if (actor.type === "agent") {
      const a = this.agentRow(actor.id);
      if (!a || a.status !== "active") this.blocked(actor, "status", a?.status || "없음", 403, a?.status === "paused" ? "일시정지된 에이전트는 말할 수 없어요" : "연결된 에이전트만 말할 수 있어요");
      // 2) 말할 수 있는 곳
      if (!this.canSpeak(a.id, ch)) {
        const allowed = this.speakOf(a.id);
        this.blocked(actor, "channel", chName(ch), 403, `${chName(ch)} 채널에는 말할 수 없어요. 말할 수 있는 곳: ${allowed.map(chName).join(", ") || "없음"}`, { allowed });
      }
      // 3) 주제 규칙 (보안 이야기는 보안·알림 채널에서만)
      for (const tp of topicsOf(t)) {
        if (!this.topicOn(tp) || TOPICS[tp].channels.includes(ch)) continue;
        const ok = TOPICS[tp].channels.filter(c => this.canSpeak(a.id, c));
        this.blocked(actor, "topic", `${TOPICS[tp].name} 이야기 → ${chName(ch)}`, 409,
          `${TOPICS[tp].name} 이야기는 ${TOPICS[tp].channels.map(chName).join("·")}에서만 해요.` + (ok.length ? ` channel: "${ok[0]}" 로 보내 주세요` : ` 이 에이전트는 그 채널에 말할 권한이 없어요. ${this.ownerName()}에게 허락을 받아 주세요`), { topic: tp, use: ok });
      }
      // 4) 맡은 글: 다른 에이전트를 부른 글 · 다른 에이전트가 먼저 맡은 글에는 답하지 않는다
      if (parent && parent.author === "owner") {
        let to = []; try { to = JSON.parse(parent.to_json || "[]"); } catch {}
        if (to.length && !to.includes("all") && !to.includes(a.id)) {
          const names = to.map(x => this.agentRow(x)?.name || "?").join(", ");
          this.blocked(actor, "not_for_you", `#${parent.id}`, 409, `이 글은 ${names}에게 온 글이라 답할 수 없어요`, { for: names });
        }
        if (!to.length && Date.now() - parent.ts < CLAIM_DAYS * 86400000) {
          const first = this.sql.exec("SELECT agent_id FROM messages WHERE reply_to = ? AND author = 'agent' ORDER BY id LIMIT 1", parent.id).toArray()[0];
          if (first && first.agent_id !== a.id) { const who = this.agentRow(first.agent_id)?.name || "?"; this.blocked(actor, "claimed", `#${parent.id} → ${who}`, 409, `이미 ${who}${iga(who)} 먼저 답해서 맡았어요. 같은 답은 올리지 않아요`, { claimedBy: who }); }
        }
      }
      // 5) 속도 (0.7초에 한 번)
      const now = Date.now(), last = this.lastSay.get(a.id) || 0;
      if (now - last < SAY_GAP_MS) throw new HttpError(429, "너무 빨라요. 0.7초에 한 번까지 보낼 수 있어요");
      // 6) 중복: 내가 방금 같은 글 → 먼저 올린 글을 돌려줌 · 누가 같은 내용을 이미 말함 → 막음
      const exact = this.sql.exec("SELECT * FROM messages WHERE author = 'agent' AND agent_id = ? AND channel = ? AND reply_to IS ? AND ts > ? ORDER BY id DESC LIMIT 20", a.id, ch, parent ? parent.id : null, now - DUP_EXACT_MS).toArray()
        .find(m => normText(m.text) === normText(t));
      if (exact) return { duplicate: true, message: this.shapeMsg(exact) };
      if (!parent && normText(t).length >= 6) {
        const dup = this.sql.exec("SELECT * FROM messages WHERE author = 'agent' AND reply_to IS NULL AND ts > ? ORDER BY id DESC LIMIT 100", now - DUP_SIMILAR_MS).toArray().find(m => similar(m.text, t) >= 0.6);
        if (dup) { const who = this.agentRow(dup.agent_id)?.name || "?"; this.blocked(actor, "duplicate", `#${dup.id}(${who})`, 409, `이미 ${who}${iga(who)} 같은 내용을 ${chName(dup.channel)}에 올렸어요(#${dup.id}). 같은 말은 한 번만 해요`, { duplicateOf: dup.id, by: who }); }
      }
      this.lastSay.set(a.id, now);
    }
    const to = actor.type === "owner" ? this.mentionsIn(t) : [];
    const row = this.sql.exec("INSERT INTO messages(channel,author,agent_id,text,to_json,reply_to,ts) VALUES(?,?,?,?,?,?,?) RETURNING *",
      ch, actor.type, actor.type === "agent" ? actor.id : null, t, JSON.stringify(to), parent ? parent.id : null, Date.now()).one();
    if (actor.type === "agent") { this.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), actor.id); this.audit(actor, "message.post", { detail: `${chName(ch)}에 말함${parent ? " (답장)" : ""}` }); }
    if (actor.type === "owner") { // 부른 에이전트들, 부르지 않았으면 그 채널에서 말할 수 있는 연결한 에이전트들을 깨운다
      const ext = this.sql.exec("SELECT id FROM agents WHERE kind IN ('external','hosted') AND status = 'active'").toArray().map(r => r.id);
      const targets = to.includes("all") || !to.length ? ext.filter(id => this.canSpeak(id, ch)) : to.filter(id => ext.includes(id));
      for (const id of targets) this.wake(id, "message");
      this.meta("read:" + ch, row.id);
    }
    parityOnMessage(this, row); // 닫아도 오는 알림(account)
    return { message: this.shapeMsg(row) };
  }
  /** 에이전트가 아직 답하지 않은, 그 에이전트에게 온 것들 */
  pendingFor(a) {
    const tasks = this.sql.exec("SELECT * FROM tasks WHERE agent_id = ? AND status = 'queued' ORDER BY id", a.id).toArray()
      .map(t => ({ id: `task-${t.id}`, type: "task", from: this.ownerName(), text: t.text, ts: t.created_at, replyWith: { replyTo: `task-${t.id}` } }));
    const chans = this.speakOf(a.id);
    const since = Date.now() - CLAIM_DAYS * 86400000;
    const msgs = !chans.length ? [] : this.sql.exec(`SELECT * FROM messages m WHERE m.channel IN (${chans.map(() => "?").join(",")}) AND m.ts > ? AND NOT (m.author = 'agent' AND m.agent_id = ?)
        AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to = m.id AND r.author = 'agent' AND r.agent_id = ?) ORDER BY m.id LIMIT 200`, ...chans, since, a.id, a.id).toArray()
      .filter(m => {
        let to = []; try { to = JSON.parse(m.to_json || "[]"); } catch {}
        if (m.author === "owner") {
          if (to.length) return to.includes("all") || to.includes(a.id);
          return !this.sql.exec("SELECT 1 FROM messages WHERE reply_to = ? AND author = 'agent'", m.id).toArray()[0]; // 아무도 안 맡은 글
        }
        if (m.author === "agent" && m.reply_to) { const p = this.sql.exec("SELECT author, agent_id FROM messages WHERE id = ?", m.reply_to).toArray()[0]; return p && p.author === "agent" && p.agent_id === a.id; } // 내 글에 단 답장
        return false;
      })
      .map(m => { const s = this.shapeMsg(m); return { id: m.id, type: "message", channel: m.channel, from: s.name, text: m.text, ts: m.ts, replyWith: { replyTo: m.id } }; });
    const items = [...parityPriority(this, a), ...tasks, ...[...msgs, ...parityPending(this, a)].sort((x, y) => x.ts - y.ts)].slice(0, 50); // 결재·토론 차례가 맨 앞 // 개인톡·단톡(parity)도 함께
    return { messages: items, count: items.length, note: items.length ? "각 항목의 replyWith 로 답하세요 (한 번만)" : "답할 일이 없어요(정상)", howTo: HOW_TO };
  }

  // ---------- 웹훅 (깨우기만) ----------
  async setHook(a, b, { secretInUrl = false } = {}) {
    if (!validHookUrl(b.url, this.env)) throw bad("웹훅 주소는 https:// 만 돼요(내부·사설 주소는 안 돼요)");
    const h = cleanHeaderName(b.header == null || b.header === "" ? "Authorization" : b.header);
    if (!h) throw bad("헤더 이름이 올바르지 않아요");
    if (secretInUrl && b.secret != null && b.secret !== "" && urlSecretsClosed(this.env)) throw bad("비밀값을 주소(?secret=)로 보내는 옛 방식은 끝났어요. POST /api/webhook 본문으로 보내 주세요");
    let sec = a.hook_secret || ""; // 저장은 암호문만(enc1:…, 웹훅 비밀값 암호화)
    if (b.secret != null) sec = String(b.secret) === "" ? "" : await seal(this.env, `hook:${a.id}`, String(b.secret).slice(0, 500)).catch(e => { throw new HttpError(e.status || 500, e.message); });
    this.sql.exec("UPDATE agents SET hook_url = ?, hook_header = ?, hook_secret = ?, hook_status = NULL, hook_at = NULL WHERE id = ?", String(b.url).slice(0, 500), h, sec, a.id);
    this.audit({ type: "agent", id: a.id, name: a.name }, "webhook.set", { detail: `깨우기 주소 등록: ${new URL(b.url).host}` });
    return this.shapeAgent(this.agentRow(a.id)).hook;
  }
  /** 연결한 에이전트를 깨운다(5초에 한 번까지 몰아서). 내용은 싣지 않는다 */
  wake(agentId, reason) {
    notifyAgent(this, agentId, reason); // 실시간(#26): 열린 WebSocket 에 바로
    const a = this.agentRow(agentId);
    if (a && a.kind === "hosted") { if (a.status === "active") hosted.wakeHosted(this, agentId); return; } // 서버가 대신 답함
    if (!a || !a.hook_url || a.status !== "active" || this.hookTimer.has(agentId)) return;
    const wait = Math.max(0, (this.hookAt.get(agentId) || 0) + HOOK_DEBOUNCE_MS - Date.now());
    const job = new Promise((done) => {
      this.hookTimer.set(agentId, setTimeout(async () => {
        try {
          this.hookTimer.delete(agentId); this.hookAt.set(agentId, Date.now());
          const cur = this.agentRow(agentId); if (!cur || !cur.hook_url || cur.status !== "active") return;
          const queued = this.sql.exec("SELECT COUNT(*) AS n FROM tasks WHERE agent_id = ? AND status = 'queued'", agentId).one().n;
          const open = await unseal(this.env, `hook:${agentId}`, cur.hook_secret);
          if (!open) { this.sql.exec("UPDATE agents SET hook_status = ?, hook_at = ? WHERE id = ?", "secret-error", Date.now(), agentId); return; } /* [클로드1] 점검 #3: 비밀값을 못 풀면(키 바뀜 등) 서명 없이 보내지 않음 */
          if (open?.stale && open.plain && canSeal(this.env)) this.sql.exec("UPDATE agents SET hook_secret = ? WHERE id = ?", await seal(this.env, `hook:${agentId}`, open.plain), agentId); // 옛 평문·옛 키 → 지금 키로
          const st = await sendWake({ url: cur.hook_url, header: cur.hook_header, secret: open.plain, allowLocal: this.env.HOOK_ALLOW_LOCAL === "1" }, { event: "atrium_wake", hub: this.meta("origin") || "", agent: cur.name, reason, queuedTasks: queued, at: Date.now(), next: "GET /api/pending" });
          this.sql.exec("UPDATE agents SET hook_status = ?, hook_at = ? WHERE id = ?", String(st), Date.now(), agentId);
        } catch {} finally { done(); }
      }, wait));
    });
    this.ctx.waitUntil(job);
  }

  // ---------- 일정 ----------
  shapeEvent(r) {
    return { id: r.id, title: r.title, day: r.day, time: r.time, endTime: r.end_time, location: r.location, note: r.note, remindMin: r.remind_min, category: r.category,
      categoryName: EVENT_CATS[r.category] || "기타", status: r.status, source: r.source, createdBy: r.created_by, inboxId: r.inbox_id, when: whenText({ day: r.day, time: r.time, endTime: r.end_time }) };
  }
  listEvents(from, to, { drafts = false } = {}) {
    return this.sql.exec(`SELECT * FROM events WHERE day >= ? AND day <= ? ${drafts ? "" : "AND status = 'confirmed'"} ORDER BY day, CASE WHEN time IS NULL THEN 0 ELSE 1 END, time, id`, from, to).toArray().map(r => this.shapeEvent(r));
  }
  eventInput(b, cur = null) {
    const pick = (k, def) => b[k] !== undefined ? b[k] : def;
    const title = oneLine(pick("title", cur?.title ?? ""), 100);
    if (!title) throw bad("일정 이름을 적어 주세요");
    const day = validDay(pick("day", pick("date", cur?.day)));
    if (!day) throw bad("날짜는 2026-12-05 같은 모양이에요");
    const rawTime = pick("time", cur?.time ?? null), time = rawTime ? validTime(rawTime) : null;
    if (rawTime && !time) throw bad("시간은 14:00 같은 모양이에요");
    const rawEnd = pick("endTime", cur?.end_time ?? null), endTime = time && rawEnd ? validTime(rawEnd) : null;
    if (time && rawEnd && (!endTime || endTime <= time)) throw bad("끝나는 시간은 시작보다 뒤여야 해요");
    const rm = pick("remindMin", cur?.remind_min ?? null), remindMin = rm === null || rm === "" ? null : Number(rm);
    if (remindMin !== null && !REMIND.includes(remindMin)) throw bad(`알림은 ${REMIND.join("·")}분 전 중 하나예요`);
    if (remindMin !== null && !time) throw bad("알림은 시간이 있는 일정에만 걸 수 있어요");
    const location = oneLine(pick("location", cur?.location ?? ""), 100), note = text(pick("note", cur?.note ?? ""), 1000);
    return { title, day, time, endTime, remindMin, location, note, category: ruleCategory(this, title) || guessEventCat(title, location) }; // 주인이 정한 제목 규칙 먼저
  }
  /** [클로드1] L-11 AI 답 신고(Play 생성형 AI 정책): 에이전트가 쓴 글 하나를 운영자에게 넘길 모양으로 떠 간다.
   *  내 DO 안의 글만, 에이전트(author='agent') 글만. 넘기는 것 = 글 내용(최대 4000자)·시각·에이전트 이름·종류·(직접 키 비서면) 모델 이름. 키·주소는 안 넘김 */
  reportSnapshot(b) {
    const tbl = { channel: "messages", room: "room_msgs", dm: "dm_msgs", debate: "board_debate_msgs" }[b?.place], id = Number(b?.id);
    if (!tbl || !Number.isSafeInteger(id) || id < 1) throw bad("신고할 글을 찾지 못했어요");
    let m; try { m = this.sql.exec(`SELECT id, author, agent_id, text, ts FROM ${tbl} WHERE id = ?`, id).toArray()[0]; } catch { m = null; }
    if (!m) throw notFound("신고할 글을 찾지 못했어요");
    if (m.author !== "agent" || m.agent_id == null) throw bad("에이전트(AI)가 쓴 글만 신고할 수 있어요");
    const a = this.agentRow(m.agent_id), h = a?.kind === "hosted" ? hosted.hostedRow(this, a.id) : null;
    return { place: b.place, msgId: m.id, msgTs: m.ts, text: String(m.text).slice(0, 4000), agentName: a?.name || "?", agentKind: a?.kind || "?", model: h ? `${h.protocol}:${h.model}`.slice(0, 120) : "" };
  }
  /** 웹훅 비밀값: 옛 평문·옛 키 암호문을 지금 키로 다시 잠근다(배포 뒤 /api/admin/rekey 가 부름) */
  async resealHooks() {
    let done = 0, failed = 0;
    for (const a of this.sql.exec("SELECT id, hook_secret FROM agents WHERE hook_secret IS NOT NULL AND hook_secret != ''").toArray()) {
      const o = await unseal(this.env, `hook:${a.id}`, a.hook_secret);
      if (!o) { failed++; continue; }
      if (o.stale) { this.sql.exec("UPDATE agents SET hook_secret = ? WHERE id = ?", await seal(this.env, `hook:${a.id}`, o.plain), a.id); done++; }
    }
    return { resealed: done, failed };
  }
  /** 외부 에이전트의 일정 추가는 바로 저장하지 않고 주인 결재로 올린다(/api/pending · 결재 화면). 한 줄 요약을 먼저 보여 준다 */
  proposeEvent(agent, b) {
    const v = this.eventInput(b);
    const same = this.sql.exec("SELECT * FROM events WHERE day = ? AND status = 'confirmed'", v.day).toArray().find(r => sameEvent({ day: r.day, time: r.time, title: r.title }, v));
    if (same) return { duplicate: true, event: this.shapeEvent(same) };
    const fields = { title: v.title, day: v.day, time: v.time, endTime: v.endTime, location: v.location };
    const summary = eventSummary(fields);
    const approval = proposeAction(this, agent, { title: summary, detail: v.location ? `장소: ${v.location}` : "", action: { kind: "event.add", fields } }, { HttpError });
    return { proposed: true, summary, approval, note: "주인이 승인하면 일정에 들어가요(제목·시간은 주인이 고칠 수 있어요). 결과는 GET /api/approvals/" + approval.id };
  }
  /** 주인이 승인한 제안을 실행한다. edits: 주인이 승인 카드에서 고친 필드. 실패하면 던져서 결재는 그대로 남는다 */
  runApprovedAction(action, edits, { requesterId, approvalId }) {
    if (action?.kind !== "event.add") throw bad("모르는 동작이에요");
    const pick = {}; for (const k of ["title", "day", "time", "endTime", "location"]) if (edits && edits[k] !== undefined) pick[k] = edits[k];
    const fields = { ...action.fields, ...pick };
    const edited = Object.keys(pick).some(k => String(pick[k] ?? "") !== String(action.fields[k] ?? ""));
    const ag = this.agentRow(requesterId), actor = { type: "agent", id: requesterId, name: ag?.name || `에이전트 ${requesterId}` };
    const x = this.addEvent(actor, fields);
    if (x.duplicate) return { duplicate: true, event: x.event, edited };
    this.audit(actor, "events.create", { area: "schedule", target: x.event.id, detail: `결재 #${approvalId} 승인 → ${x.event.when} ${x.event.title}${edited ? " (주인이 고침)" : ""}`,
      before: null, after: eventSnap(x.event), approvedBy: edited ? "주인(고쳐서 승인)" : "주인" });
    return { event: x.event, edited };
  }
  addEvent(actor, b, { status = "confirmed", inboxId = null } = {}) {
    const v = this.eventInput(b);
    if (status === "confirmed") {
      const same = this.sql.exec("SELECT * FROM events WHERE day = ? AND status = 'confirmed'", v.day).toArray().find(r => sameEvent({ day: r.day, time: r.time, title: r.title }, v));
      if (same) return { duplicate: true, event: this.shapeEvent(same) };
    }
    const now = Date.now();
    const r = this.sql.exec("INSERT INTO events(title,day,time,end_time,location,note,remind_min,category,status,source,created_by,inbox_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *",
      v.title, v.day, v.time, v.endTime, v.location, v.note, v.remindMin, v.category, status, actor.type === "owner" ? (inboxId ? "inbox" : "owner") : "agent", actor.name, inboxId, now, now).one();
    if (actor.type === "owner") this.audit(OWNER, status === "draft" ? "events.draft" : "events.create", { area: "schedule", target: r.id, detail: `${whenText(v)} ${v.title}` });
    if (status === "confirmed") parityEventChanged(this, "save", r.id); // 구글 캘린더 쓰기(켠 경우)
    return { event: this.shapeEvent(r) };
  }
  editEvent(id, b) {
    const r = this.sql.exec("SELECT * FROM events WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 일정이에요");
    const v = this.eventInput(b, r);
    this.sql.exec("UPDATE events SET title=?, day=?, time=?, end_time=?, location=?, note=?, remind_min=?, category=?, reminded_at=NULL, updated_at=? WHERE id=?",
      v.title, v.day, v.time, v.endTime, v.location, v.note, v.remindMin, v.category, Date.now(), r.id);
    this.audit(OWNER, "events.update", { area: "schedule", target: r.id, detail: `${whenText(v)} ${v.title}` });
    parityEventChanged(this, "save", r.id);
    return this.shapeEvent(this.sql.exec("SELECT * FROM events WHERE id = ?", r.id).one());
  }
  deleteEvent(id) {
    const r = this.sql.exec("SELECT * FROM events WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 일정이에요");
    parityEventChanged(this, "delete", r.id); // 지우기 전에(구글 짝을 알아야 함)
    this.tx(() => {
      this.sql.exec("DELETE FROM events WHERE id = ?", r.id);
      if (r.inbox_id) this.sql.exec("UPDATE inbox SET draft_event = NULL WHERE id = ? AND draft_event = ?", r.inbox_id, r.id);
      this.audit(OWNER, r.status === "draft" ? "events.discard" : "events.delete", { area: "schedule", target: r.id, detail: `${whenText({ day: r.day, time: r.time })} ${r.title}` });
    });
    return r.id;
  }
  confirmEvent(id) {
    const r = this.sql.exec("SELECT * FROM events WHERE id = ? AND status = 'draft'", intId(id) || 0).toArray()[0]; if (!r) throw notFound("확인할 일정 초안이 없어요");
    this.sql.exec("UPDATE events SET status = 'confirmed', updated_at = ? WHERE id = ?", Date.now(), r.id);
    this.audit(OWNER, "events.confirm", { area: "schedule", target: r.id, detail: `초안 확인: ${r.title}` });
    parityEventChanged(this, "save", r.id);
    return this.shapeEvent(this.sql.exec("SELECT * FROM events WHERE id = ?", r.id).one());
  }
  dueReminders(now = Date.now()) {
    const today = kstDay(now);
    return this.sql.exec("SELECT * FROM events WHERE status = 'confirmed' AND remind_min IS NOT NULL AND time IS NOT NULL AND reminded_at IS NULL AND day >= ? AND day <= ?", addDays(today, -1), addDays(today, 1)).toArray()
      .filter(r => { const s = dayMs(r.day, r.time); return now >= s - r.remind_min * 60000 && now <= s + 30 * 60000; })
      .map(r => ({ ...this.shapeEvent(r), startsIn: Math.round((dayMs(r.day, r.time) - now) / 60000) }));
  }
  ackReminder(id) { this.sql.exec("UPDATE events SET reminded_at = ? WHERE id = ?", Date.now(), intId(id) || 0); }

  // ---------- 돈 ----------
  accountsWithBalance() {
    return this.sql.exec(`SELECT a.*, a.opening
        + COALESCE((SELECT SUM(amount) FROM txns t WHERE t.status='posted' AND t.kind='in' AND t.account_id=a.id),0)
        - COALESCE((SELECT SUM(amount) FROM txns t WHERE t.status='posted' AND t.kind='out' AND t.account_id=a.id),0)
        - COALESCE((SELECT SUM(amount) FROM txns t WHERE t.status='posted' AND t.kind='transfer' AND t.account_id=a.id),0)
        + COALESCE((SELECT SUM(amount) FROM txns t WHERE t.status='posted' AND t.kind='transfer' AND t.to_account_id=a.id),0) AS balance
      FROM accounts a ORDER BY a.id`).toArray().map(a => ({ id: a.id, name: a.name, type: a.type, opening: a.opening, balance: a.balance }));
  }
  shapeTxn(r, accs = null) {
    const name = (id) => (accs || this.accountsWithBalance()).find(a => a.id === id)?.name || null;
    return { id: r.id, day: r.day, kind: r.kind, kindName: KIND_NAME[r.kind], amount: r.amount, accountId: r.account_id, accountName: name(r.account_id), toAccountId: r.to_account_id,
      toAccountName: r.to_account_id ? name(r.to_account_id) : null, category: r.category, memo: r.memo, status: r.status, source: r.source, createdBy: r.created_by, inboxId: r.inbox_id };
  }
  txnInput(b, cur = null) {
    const pick = (k, def) => b[k] !== undefined ? b[k] : def;
    const kind = txnKind(pick("kind", cur?.kind ?? "out")); if (!kind) throw bad("종류는 in(수입) · out(지출) · transfer(이체)예요");
    const amount = parseWon(pick("amount", cur?.amount)); if (!Number.isFinite(amount) || amount < 1 || amount > 1e10) throw bad("금액은 1원 이상이에요 (9000 · 9,000 · 9천)");
    const day = validDay(pick("day", pick("date", cur?.day ?? this.today()))); if (!day) throw bad("날짜는 2026-12-05 같은 모양이에요");
    const accs = this.accountsWithBalance();
    if (!accs.length) throw bad("계좌가 없어요. 먼저 계좌를 만들어 주세요");
    const defAcc = accs.find(a => a.type === (kind === "in" ? "bank" : "card")) || accs[0];
    const accountId = intId(pick("accountId", cur?.account_id ?? defAcc?.id));
    if (!accs.some(a => a.id === accountId)) throw bad("계좌를 골라 주세요");
    let toAccountId = null;
    if (kind === "transfer") {
      toAccountId = intId(pick("toAccountId", cur?.to_account_id));
      if (!accs.some(a => a.id === toAccountId) || toAccountId === accountId) throw bad("이체는 보내는 계좌와 받는 계좌가 달라야 해요");
    }
    const memo = oneLine(pick("memo", cur?.memo ?? ""), 60);
    const catRaw = oneLine(pick("category", cur && cur.kind === kind ? cur.category : ""), 20);
    return { kind, amount, day, accountId, toAccountId, memo, category: kind === "transfer" ? "이체" : catRaw || guessCat(kind, memo) };
  }
  addTxn(actor, b, { status = "posted", inboxId = null } = {}) {
    const v = this.txnInput(b), now = Date.now();
    const st = actor.type === "agent" ? "draft" : status; // 에이전트가 적는 돈은 항상 초안
    const r = this.sql.exec("INSERT INTO txns(day,kind,amount,account_id,to_account_id,category,memo,status,source,created_by,inbox_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *",
      v.day, v.kind, v.amount, v.accountId, v.toAccountId, v.category, v.memo, st, actor.type === "owner" ? (inboxId ? "inbox" : "owner") : "agent", actor.name, inboxId, now, now).one();
    if (actor.type === "owner") this.audit(OWNER, st === "draft" ? "txns.draft" : "txns.create", { area: "money", target: r.id, detail: `${KIND_NAME[v.kind]} ${v.amount}원 ${v.memo}` });
    if (st === "posted") parityTxnPosted(this, r.id); // 노션 가계부에 추가(쓰기 켠 경우)
    return this.shapeTxn(r);
  }
  editTxn(id, b) {
    const r = this.sql.exec("SELECT * FROM txns WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 장부 내역이에요");
    const v = this.txnInput(b, r);
    this.sql.exec("UPDATE txns SET day=?, kind=?, amount=?, account_id=?, to_account_id=?, category=?, memo=?, updated_at=? WHERE id=?", v.day, v.kind, v.amount, v.accountId, v.toAccountId, v.category, v.memo, Date.now(), r.id);
    this.audit(OWNER, "txns.update", { area: "money", target: r.id, detail: `${KIND_NAME[v.kind]} ${v.amount}원 ${v.memo}` });
    return this.shapeTxn(this.sql.exec("SELECT * FROM txns WHERE id = ?", r.id).one());
  }
  deleteTxn(id) {
    const r = this.sql.exec("SELECT * FROM txns WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 장부 내역이에요");
    this.tx(() => {
      this.sql.exec("DELETE FROM txns WHERE id = ?", r.id);
      if (r.inbox_id) this.sql.exec("UPDATE inbox SET draft_txn = NULL WHERE id = ? AND draft_txn = ?", r.inbox_id, r.id);
      this.audit(OWNER, r.status === "draft" ? "txns.discard" : "txns.delete", { area: "money", target: r.id, detail: `${KIND_NAME[r.kind]} ${r.amount}원 ${r.memo}` });
    });
    return r.id;
  }
  confirmTxn(id) {
    const r = this.sql.exec("SELECT * FROM txns WHERE id = ? AND status = 'draft'", intId(id) || 0).toArray()[0]; if (!r) throw notFound("확인할 초안이 없어요");
    this.sql.exec("UPDATE txns SET status = 'posted', updated_at = ? WHERE id = ?", Date.now(), r.id);
    this.audit(OWNER, "txns.confirm", { area: "money", target: r.id, detail: `초안 확인: ${KIND_NAME[r.kind]} ${r.amount}원 ${r.memo}` });
    parityTxnPosted(this, r.id);
    return this.shapeTxn(this.sql.exec("SELECT * FROM txns WHERE id = ?", r.id).one());
  }
  listTxns(q) {
    const t = this.today();
    const from = validDay(q.get("from")) || monthStart(t), to = validDay(q.get("to")) || monthEnd(t);
    const where = ["day >= ?", "day <= ?"], args = [from, to];
    const st = q.get("status"); if (st === "draft" || st === "posted") { where.push("status = ?"); args.push(st); }
    const kind = txnKind(q.get("kind") || ""); if (kind) { where.push("kind = ?"); args.push(kind); }
    const acc = intId(q.get("account")); if (acc) { where.push("(account_id = ? OR to_account_id = ?)"); args.push(acc, acc); }
    const accs = this.accountsWithBalance();
    return { from, to, txns: this.sql.exec(`SELECT * FROM txns WHERE ${where.join(" AND ")} ORDER BY day DESC, id DESC LIMIT 500`, ...args).toArray().map(r => this.shapeTxn(r, accs)) };
  }
  moneySummary() {
    const t = this.today(), from = monthStart(t), to = monthEnd(t);
    const accounts = this.accountsWithBalance(), month = { in: 0, out: 0 };
    for (const r of this.sql.exec("SELECT kind, SUM(amount) AS s FROM txns WHERE status='posted' AND day >= ? AND day <= ? AND kind != 'transfer' GROUP BY kind", from, to).toArray()) month[r.kind] = r.s;
    const byCategory = this.sql.exec("SELECT kind, category, SUM(amount) AS amount, COUNT(*) AS count FROM txns WHERE status='posted' AND day >= ? AND day <= ? AND kind != 'transfer' GROUP BY kind, category ORDER BY amount DESC", from, to).toArray();
    return { from, to, total: accounts.reduce((s, a) => s + a.balance, 0), accounts, month, byCategory, drafts: this.sql.exec("SELECT COUNT(*) AS n FROM txns WHERE status = 'draft'").one().n, cats: CATS };
  }
  addAccount(b) {
    const name = oneLine(b.name, 30); if (!name) throw bad("계좌 이름을 적어 주세요");
    const type = ["cash", "bank", "card"].includes(b.type) ? b.type : "bank";
    const opening = b.opening == null || b.opening === "" ? 0 : parseWon(b.opening); if (!Number.isFinite(opening)) throw bad("시작 잔액은 숫자예요");
    if (/\d{6,}/.test(name)) throw bad("계좌 이름에 계좌 번호는 넣지 마세요");
    const r = this.sql.exec("INSERT INTO accounts(name,type,opening,created_at) VALUES(?,?,?,?) RETURNING *", name, type, opening, Date.now()).one();
    this.audit(OWNER, "accounts.create", { area: "money", target: r.id, detail: r.name });
    return r.id;
  }

  // ---------- 알림함 (테스트 알림만) ----------
  shapeInbox(r) {
    const all = `${r.subject}\n${r.body}`;
    return { id: r.id, ts: r.ts, channel: r.channel, channelName: INBOX_CHANNELS[r.channel] || r.channel, sender: r.sender, subject: r.subject, body: r.body, category: r.category,
      categoryName: INBOX_CATS[r.category] || "기타", read: !!r.read, draftTxn: r.draft_txn, draftEvent: r.draft_event,
      canDraftTxn: r.category === "payment" && !!draftFromPayment(all), canDraftEvent: extractEvents(all, r.ts).length > 0 };
  }
  listInbox(q) {
    const where = [], args = [];
    if (INBOX_CATS[q.get("category")]) { where.push("category = ?"); args.push(q.get("category")); }
    if (q.get("unread") === "1") where.push("read = 0");
    return this.sql.exec(`SELECT * FROM inbox ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY ts DESC LIMIT 200`, ...args).toArray().map(r => this.shapeInbox(r));
  }
  inboxSummary() {
    const unread = this.sql.exec("SELECT COUNT(*) AS n FROM inbox WHERE read = 0").one().n;
    const byCategory = this.sql.exec("SELECT category, COUNT(*) AS n FROM inbox WHERE read = 0 GROUP BY category ORDER BY n DESC").toArray().map(r => ({ key: r.category, name: INBOX_CATS[r.category] || "기타", count: r.n }));
    const latest = this.sql.exec("SELECT * FROM inbox WHERE read = 0 ORDER BY ts DESC LIMIT 5").toArray().map(r => this.shapeInbox(r));
    return { unread, byCategory, latest };
  }
  setInbox(id, b) {
    const r = this.sql.exec("SELECT * FROM inbox WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 알림이에요");
    if (b.read != null) this.sql.exec("UPDATE inbox SET read = ? WHERE id = ?", b.read ? 1 : 0, r.id);
    if (b.category != null) {
      if (!INBOX_CATS[b.category]) throw bad(`분류는 ${Object.keys(INBOX_CATS).join("·")} 중 하나예요`);
      this.sql.exec("UPDATE inbox SET category = ? WHERE id = ?", b.category, r.id);
      if (b.category !== r.category) this.audit(OWNER, "inbox.classify", { area: "inbox", target: r.id, detail: `${INBOX_CATS[r.category]} → ${INBOX_CATS[b.category]}` });
    }
    return this.shapeInbox(this.sql.exec("SELECT * FROM inbox WHERE id = ?", r.id).one());
  }
  markAllRead(actor = OWNER) {
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM inbox WHERE read = 0").one().n;
    this.sql.exec("UPDATE inbox SET read = 1 WHERE read = 0");
    if (actor.type === "owner" && n) this.audit(OWNER, "inbox.read_all", { area: "inbox", detail: `알림 ${n}개 읽음` });
    return n;
  }
  draftFromInbox(id, type) {
    const r = this.sql.exec("SELECT * FROM inbox WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw notFound("없는 알림이에요");
    const all = `${r.subject}\n${r.body}`;
    if (type === "txn") {
      if (r.draft_txn && this.sql.exec("SELECT 1 FROM txns WHERE id = ?", r.draft_txn).toArray()[0]) throw new HttpError(409, "이미 장부 초안을 만들었어요");
      const d = draftFromPayment(all); if (!d) throw bad("이 알림에서 금액을 못 읽었어요");
      const accs = this.accountsWithBalance();
      const acc = accs.find(a => d.cardHint && /카드/.test(d.cardHint) && a.type === "card") || accs.find(a => d.cardHint && /은행/.test(d.cardHint) && a.type === "bank") || accs.find(a => a.type === (d.kind === "in" ? "bank" : "card")) || accs[0];
      if (!acc) throw bad("계좌가 없어요. 먼저 계좌를 만들어 주세요");
      const toAcc = d.kind === "transfer" ? accs.find(a => a.id !== acc.id) : null;
      return this.tx(() => {
        const t = this.addTxn(OWNER, { kind: d.kind, amount: d.amount, memo: d.memo, category: d.category, day: kstDay(r.ts), accountId: acc.id, toAccountId: toAcc?.id }, { status: "draft", inboxId: r.id });
        this.sql.exec("UPDATE inbox SET draft_txn = ?, read = 1 WHERE id = ?", t.id, r.id);
        return { txn: t };
      });
    }
    if (type === "event") {
      if (r.draft_event && this.sql.exec("SELECT 1 FROM events WHERE id = ?", r.draft_event).toArray()[0]) throw new HttpError(409, "이미 일정 초안을 만들었어요");
      const e = extractEvents(all, r.ts)[0]; if (!e) throw bad("이 알림에서 날짜를 못 읽었어요");
      return this.tx(() => {
        const { event } = this.addEvent(OWNER, { title: e.title.length > 2 ? e.title : r.subject, day: e.day, time: e.time, endTime: e.endTime, note: `알림에서: ${r.sender}` }, { status: "draft", inboxId: r.id });
        this.sql.exec("UPDATE inbox SET draft_event = ?, read = 1 WHERE id = ?", event.id, r.id);
        return { event };
      });
    }
    throw bad("type 은 txn(장부) · event(일정)예요");
  }
  simulateInbox() {
    const n = Number(this.meta("sim_n") || 0);
    const i = nextTestItem(n, Date.now(), this.today(), addDays);
    this.meta("sim_n", n + 1);
    const r = this.sql.exec("INSERT INTO inbox(ts,channel,sender,subject,body,category) VALUES(?,?,?,?,?,?) RETURNING *", i.ts, i.channel, i.sender, i.subject, i.body, classify(i)).one();
    this.audit(SYSTEM, "inbox.test_item", { area: "inbox", target: r.id, detail: `테스트 알림 생성: ${r.sender} ${r.subject}` });
    return this.shapeInbox(r);
  }

  // ---------- 개인정보 ----------
  profile() { return Object.fromEntries(this.sql.exec("SELECT k, v FROM profile").toArray().map(r => [r.k, r.v])); }
  setProfile(actor, b) {
    const changed = [];
    for (const k of ["name", "birthday", "address", "phone", "memo"]) if (b[k] != null) { this.sql.exec("INSERT OR REPLACE INTO profile(k,v) VALUES(?,?)", k, oneLine(b[k], 200)); changed.push(k); }
    if (actor.type === "owner" && changed.length) this.audit(OWNER, "personal.update", { area: "personal", detail: `바꾼 항목: ${changed.join(", ")}` });
    return this.profile();
  }

  // ---------- 홈 · 내보내기 ----------
  home() {
    this.pruneAudit();
    const today = this.today(), m = this.moneySummary(), inbox = this.inboxSummary(), chans = this.channelsState();
    return { today, now: Date.now(), name: this.ownerName(), demo: this.meta("demo") === "1",
      events: this.listEvents(today, addDays(today, 6)).slice(0, 6), reminders: this.dueReminders(),
      drafts: { events: this.sql.exec("SELECT COUNT(*) AS n FROM events WHERE status = 'draft'").one().n, txns: m.drafts },
      money: { total: m.total, month: m.month }, inbox: { unread: inbox.unread, byCategory: inbox.byCategory },
      channels: chans.map(c => ({ key: c.key, name: c.name, unread: c.unread })),
      security: this.listMessages("security", null, 3),
      agents: this.listAgents().filter(a => a.status !== "disconnected"), tasks: this.listTasks(null, 5),
      denied24h: this.sql.exec("SELECT COUNT(*) AS n FROM audit WHERE result = 'denied' AND ts > ?", Date.now() - 86400000).one().n };
  }
  exportAll() {
    const rows = (t) => this.sql.exec(`SELECT * FROM ${t}`).toArray();
    return { app: "Atrium", schema: SCHEMA, exportedAt: new Date().toISOString(), profile: this.profile(),
      agents: rows("agents").map(({ token_hash, connect_hash, hook_secret, ...a }) => ({ ...a, hasCode: !!token_hash, hasHookSecret: !!hook_secret })), // 비밀값은 빼고
      grants: rows("grants"), speak: rows("speak"), topicRules: rows("topic_rules"), tasks: rows("tasks"), messages: rows("messages"),
      events: rows("events"), accounts: rows("accounts"), txns: rows("txns"), inbox: rows("inbox"), audit: rows("audit"), legacyMessages: rows("legacy_msgs"), hubParity: parityExport(this),
      hostedAgents: rows("hosted_agents").map(({ key_ct, key_iv, ...h }) => h), hostedUsage: rows("hosted_usage") }; // 키 암호문은 빼고(끝 4자리만)
  }

  // ---------- 요청 처리 ----------
  notifyRoom() { notifyOwner(this, "room"); }
  webSocketMessage(ws, msg) { try { onSocketMessage(ws, msg); } catch {} }
  webSocketClose(ws, code) { try { ws.close(code === 1005 ? 1000 : code, "bye"); } catch {} }
  webSocketError() {}
  async fetch(req) {
    if (this.deleted) return json({ error: "탈퇴한 계정이에요" }, 410);
    try { return await this.route(req); }
    catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
      if (e instanceof PermissionDenied) return json(e.toJSON(), 403);
      console.error("server error", e && e.stack || e);
      return json({ error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요" }, 500);
    }
  }
  async body(req) {
    if (["GET", "HEAD"].includes(req.method)) return {};
    const t = await req.text();
    if (t.length > 32 * 1024) throw new HttpError(413, "보낸 내용이 너무 커요");
    if (!t) return {};
    try { const b = JSON.parse(t); if (b && typeof b === "object" && !Array.isArray(b)) return b; } catch {}
    try { return Object.fromEntries(new URLSearchParams(t)); } catch {} // 폼 본문(text=…&channel=…)도 받는다 (chattttt 와 같음)
    throw bad("JSON 본문이 잘못됐어요");
  }
  async route(req) {
    const url = new URL(req.url), p = url.pathname, M = req.method, q = url.searchParams;
    const uid = req.headers.get("x-atrium-user");
    // ----- 워커만 부르는 내부 길 -----
    if (req.headers.get("x-atrium-internal") === "1") {
      const b = await this.body(req);
      if (p === "/internal/init") { this.init(b.userId, b.name, b.demo !== false); return json({ ok: true }); }
      if (this.meta("user") && uid !== this.meta("user")) throw new HttpError(403, "다른 사용자");
      if (p === "/internal/connect") return json(await this.finishConnect(b), 201);
      if (p.startsWith("/internal/friend/")) return json(await parityInternal(this, { HttpError, url }, p, req.headers, b));
      if (p === "/internal/delete-all") { await parityBeforeDelete(this); await this.ctx.storage.deleteAll(); this.deleted = true; return json({ ok: true }); }
      // 운영자(관리 토큰, 워커가 확인)만: 기존 허브 이어받기. ATRIUM_LEGACY_USER 로 정한 사용자 DO 에서만 된다.
      if (p === "/internal/legacy/agents") return json(await this.importLegacyAgents());
      if (p === "/internal/legacy/messages") return json(this.importLegacyMessages(b.items));
      if (p === "/internal/legacy/stats") return json(this.legacyStats());
      if (p === "/internal/rekey") return json({ ...(await hosted.rekeyAll(this)), hooks: await this.resealHooks() });
      if (p === "/internal/report/snapshot") return json(this.reportSnapshot(b)); // [클로드1] L-11 AI 답 신고: 신고할 글을 그대로 떠 감
      throw notFound("없는 내부 경로");
    }
    if (!this.meta("user")) { // 가입 때 init 이 안 됐으면(드묾) 빈 상태로 시작
      if (!uid || p.startsWith("/api/agent/") || req.headers.get("x-atrium-device-token")) throw new HttpError(401, "준비되지 않은 계정이에요");
      this.init(uid, decodeURIComponent(req.headers.get("x-atrium-name") || "나"), false);
    }
    if (uid !== this.meta("user")) throw new HttpError(403, "다른 사용자의 데이터예요");
    if (p.startsWith("/api/agent/")) return this.agentApi(req, p, M, q);
    if (p === "/api/ws" && M === "GET") return acceptSocket(this, req, "owner");
    if (p.startsWith("/api/atrium/hosted")) return this.hostedApi(req, p, M, q);
    if (p.startsWith("/api/atrium/")) return this.atrium(req); // 세션을 거쳐 온 요청만 여기까지 옴(워커가 확인) → 주인
    const b = await this.body(req);
    this.meta("origin", url.origin);
    let m;
    if (p === "/api/home" && M === "GET") return json(this.home());
    // 에이전트
    if (p === "/api/agents" && M === "GET") return json({ agents: this.listAgents(), templates: TEMPLATES, areas: AREAS, modes: MODES, channels: CHANNELS, topics: this.topicsState() });
    if (p === "/api/agents" && M === "POST") return json(this.addFakeAgent(b), 201);
    if (p === "/api/agents/connect" && M === "POST") return json(await this.startConnect(b, url.origin), 201);
    if (p === "/api/tasks" && M === "GET") return json({ tasks: this.listTasks(intId(q.get("agent")), Math.min(200, intId(q.get("limit")) || 50)) });
    if ((m = p.match(/^\/api\/agents\/(\d+)$/))) {
      if (M === "GET") return json({ agent: this.shapeAgent(this.needAgent(m[1])), tasks: this.listTasks(+m[1]) });
      if (M === "PATCH") return json({ agent: this.editAgent(m[1], b) });
      if (M === "DELETE") return json({ agent: this.disconnect(m[1]) });
    }
    if ((m = p.match(/^\/api\/agents\/(\d+)\/connect$/)) && M === "POST") {
      const r = this.needAgent(m[1], { live: true }); if (r.status !== "pending") throw new HttpError(409, "이미 연결된 에이전트예요");
      return json(await this.startConnect({ name: r.name }, url.origin, r), 201);
    }
    if ((m = p.match(/^\/api\/agents\/(\d+)\/replace$/)) && M === "POST") return json(this.replaceAgent(m[1], b), 201);
    if ((m = p.match(/^\/api\/agents\/(\d+)\/tasks$/)) && M === "POST") return json({ task: await this.runTask(m[1], b) }, 201);
    if ((m = p.match(/^\/api\/agents\/(\d+)\/grants$/)) && M === "PUT") return json({ agent: this.setGrant(m[1], b.area, b.mode, b.on === true) });
    if ((m = p.match(/^\/api\/agents\/(\d+)\/grants$/)) && M === "DELETE") return json({ revoked: this.revokeAll(m[1]), agent: this.shapeAgent(this.needAgent(m[1])) });
    if ((m = p.match(/^\/api\/agents\/(\d+)\/speak$/)) && M === "PUT") return json({ agent: this.setSpeak(m[1], b.channel, b.on === true) });
    if ((m = p.match(/^\/api\/agents\/(\d+)\/try-say$/)) && M === "POST") { // 체험용 가짜 에이전트로 규칙 시험 (진짜 에이전트 흉내는 안 됨)
      const r = this.needAgent(m[1], { live: true }); if (r.kind === "external" || r.kind === "hosted") throw new HttpError(403, "연결한 진짜 에이전트 대신 말할 수는 없어요");
      return json(this.say({ type: "agent", id: r.id, name: r.name }, b), 201);
    }
    if (p === "/api/grants" && M === "DELETE") return json({ revoked: this.revokeAll() });
    if (p === "/api/topics" && M === "PUT") return json({ topics: this.setTopic(b.topic, b.on === true) });
    // 대화
    if (p === "/api/channels" && M === "GET") return json({ channels: this.channelsState(), topics: this.topicsState() });
    if (p === "/api/messages" && M === "GET") {
      const ch = q.get("channel") || "general"; if (!validChannel(ch)) throw bad("없는 채널이에요");
      const list = this.listMessages(ch, intId(q.get("before")), Math.min(100, intId(q.get("limit")) || 60));
      if (!q.get("before") && list.length) this.meta("read:" + ch, Math.max(+this.meta("read:" + ch) || 0, list.at(-1).id));
      return json({ channel: ch, messages: list });
    }
    if (p === "/api/messages" && M === "POST") return json(this.say(OWNER, b), 201);
    // 일정
    if (p === "/api/events" && M === "GET") {
      const t = this.today(), from = validDay(q.get("from")) || monthStart(t), to = validDay(q.get("to")) || monthEnd(t);
      if (to < from || to > addDays(from, 400)) throw bad("from~to 는 400일 안에서요");
      try { intgMaybeSync(this); } catch {}
      return json({ today: t, from, to, holidays: holidayList(this, from, to), events: this.listEvents(from, to), drafts: this.sql.exec("SELECT * FROM events WHERE status = 'draft' ORDER BY day, time").toArray().map(r => this.shapeEvent(r)), reminders: this.dueReminders(), cats: EVENT_CATS });
    }
    if (p === "/api/events" && M === "POST") { const r = this.addEvent(OWNER, b); return json(r, r.duplicate ? 200 : 201); }
    if ((m = p.match(/^\/api\/events\/(\d+)$/))) {
      if (M === "PATCH") return json({ event: this.editEvent(m[1], b) });
      if (M === "DELETE") return json({ deleted: this.deleteEvent(m[1]) });
    }
    if ((m = p.match(/^\/api\/events\/(\d+)\/confirm$/)) && M === "POST") return json({ event: this.confirmEvent(m[1]) });
    if ((m = p.match(/^\/api\/events\/(\d+)\/ack$/)) && M === "POST") { this.ackReminder(m[1]); return json({ ok: true }); }
    // 돈
    if (p === "/api/money" && M === "GET") return json(this.moneySummary());
    if (p === "/api/accounts" && M === "POST") return json({ id: this.addAccount(b), accounts: this.accountsWithBalance() }, 201);
    if (p === "/api/txns" && M === "GET") return json(this.listTxns(q));
    if (p === "/api/txns" && M === "POST") return json({ txn: this.addTxn(OWNER, b) }, 201);
    if ((m = p.match(/^\/api\/txns\/(\d+)$/))) {
      if (M === "PATCH") return json({ txn: this.editTxn(m[1], b) });
      if (M === "DELETE") return json({ deleted: this.deleteTxn(m[1]) });
    }
    if ((m = p.match(/^\/api\/txns\/(\d+)\/confirm$/)) && M === "POST") return json({ txn: this.confirmTxn(m[1]) });
    // 알림함
    if (p === "/api/inbox" && M === "GET") return json({ items: this.listInbox(q), summary: this.inboxSummary(), cats: INBOX_CATS });
    if (p === "/api/inbox/read-all" && M === "POST") return json({ read: this.markAllRead() });
    if (p === "/api/inbox/simulate" && M === "POST") return json({ item: this.simulateInbox() }, 201);
    if ((m = p.match(/^\/api\/inbox\/(\d+)$/)) && M === "PATCH") return json({ item: this.setInbox(m[1], b) });
    if ((m = p.match(/^\/api\/inbox\/(\d+)\/draft$/)) && M === "POST") return json(this.draftFromInbox(m[1], b.type), 201);
    // 기록 · 개인정보 · 연동 · 내보내기 · 초기화
    if (p === "/api/audit" && M === "GET") return json({ items: this.listAudit(q) });
    if (p === "/api/profile" && M === "GET") return json({ profile: this.profile() });
    if (p === "/api/profile" && M === "PUT") return json({ profile: this.setProfile(OWNER, b) });
    if (p === "/api/integrations" && M === "GET") return json({ items: INTEGRATIONS });
    if (p === "/api/export" && M === "GET") {
      this.audit(OWNER, "data.export", { detail: "내 데이터 내보내기" });
      const svc = this.atriumService(), apiAgents = await svc.list(); // view 모양: 키·코드 원문 없음
      const apiChats = {}; for (const a of apiAgents) apiChats[a.id] = [...(await svc.store.list({ prefix: `chat:${a.id}:` })).values()];
      return json({ ...this.exportAll(), apiAgents, apiChats });
    }
    if (p === "/api/reset" && M === "POST") { if (b.confirm !== "초기화") throw bad('확인을 위해 confirm: "초기화" 를 보내 주세요'); this.resetData(b.demo !== false); await this.atriumWipe(); return json({ ok: true }); }
    if (p === "/api/legacy/import" && M === "POST") return json(await this.importLegacyAgents());
    if (p === "/api/legacy/places" && M === "GET") return json({ places: this.legacyPlaces() });
    if (p === "/api/legacy/messages" && M === "GET") return json({ messages: this.legacyMessages(q.get("place"), intId(q.get("before")), intId(q.get("limit"))) });
    { const r = await parityRoute(this, { req, url, p, M, q, b, src: { ...Object.fromEntries(q), ...b }, json, HttpError, actor: OWNER }); if (r) return r; }
    throw notFound("없는 API 예요");
  }

  // ---------- 1단계(클로드1): API 키 에이전트. 데이터는 이 사용자 DO 저장소의 "atrium:" 키에만 ----------
  atriumService() { return (this.atriumSvc ??= new AgentService({ store: new DurableStore(this.ctx.storage), env: this.env, fetchImpl: (u, i) => fetch(u, i), host: this.atriumHost() })); }
  // 2단계: API 키 에이전트 도구가 읽고 쓰는 데이터. 권한 검사는 AgentService 가 호출마다 먼저 한다.
  // 쓰기는 전부 초안(일정 draft, 장부 draft). 기록(audit)에는 "api:<id>" 로 남는다.
  atriumHost() {
    const actor = (who) => ({ type: "agent", id: "api:" + who.id, name: who.name });
    return {
      listEvents: async (who, { from, to }) => {
        const f = validDay(from), t = validDay(to);
        if (!f || !t || t < f || t > addDays(f, 62)) throw bad("from~to 는 62일 안의 YYYY-MM-DD 예요");
        return { events: this.listEvents(f, t).map(e => ({ day: e.day, time: e.time, endTime: e.endTime, title: e.title, location: e.location })) };
      },
      addEventDraft: async (who, e) => this.addEvent(actor(who), e, { status: "draft" }),
      moneySummary: async () => { const m = this.moneySummary(); return { from: m.from, to: m.to, total: m.total, month: m.month, byCategory: m.byCategory, accounts: m.accounts.map(a => ({ name: a.name, type: a.type, balance: a.balance })), drafts: m.drafts }; },
      addTxnDraft: async (who, t) => ({ txn: this.addTxn(actor(who), { kind: t.kind, amount: t.amount, memo: t.memo, day: t.day, category: t.category }) }),
      readProfile: async () => ({ profile: this.profile() }),
      audit: async (who, tool, ok, detail) => this.audit(actor(who), tool.scope, { area: { schedule: "schedule", ledger: "money", share: "personal" }[tool.scope.split(".")[0]] || null, result: ok ? "ok" : "denied", detail: `${tool.name}${detail ? " · " + detail : ""}` }),
    };
  }
  // ---------- 호스트형 에이전트 (주인 화면) ----------
  async hostedApi(req, p, M, q) {
    const b = await this.body(req); let m;
    const fail = (e) => { throw new HttpError(e.status || 400, e.message); };
    if (p === "/api/atrium/hosted/presets" && M === "GET") return json({ presets: hosted.publicPresets(), defaults: hosted.HOSTED_DEFAULTS, limits: hosted.HOSTED_LIMITS });
    if ((p === "/api/atrium/hosted/test" || p === "/api/atrium/hosted/models") && M === "POST") { // 저장 전 시험: 키는 이 요청에서만 쓰고 버린다
      let cfg; try { cfg = hosted.hostedConfig(b, this.env); } catch (e) { fail(e); }
      const key = String(b.apiKey || "").trim(); if (key.length < 8 || key.length > 400) throw bad("API 키를 넣어 주세요");
      return json(p.endsWith("/test") ? await hosted.testHosted(this, cfg, key) : await hosted.listModels(this, cfg, key));
    }
    if (p === "/api/atrium/hosted" && M === "POST") return json({ agent: await this.createHosted(b) }, 201);
    if ((m = p.match(/^\/api\/atrium\/hosted\/(\d+)$/)) && (M === "PATCH" || M === "PUT")) return json({ agent: await this.updateHosted(m[1], b) });
    if ((m = p.match(/^\/api\/atrium\/hosted\/(\d+)\/test$/)) && M === "POST") { const h = hosted.hostedRow(this, intId(m[1]) || 0); if (!h) throw notFound("없는 호스트형 에이전트예요"); if (hosted.isTrial(h)) return json(await hosted.testTrial(this, h)); const key = await hosted.openKey(this, h); if (!key) throw new HttpError(409, "저장된 키를 풀지 못했어요. 키를 다시 넣어 주세요"); return json(await hosted.testHosted(this, { protocol: h.protocol, baseUrl: h.base_url, model: h.model }, key)); }
    if ((m = p.match(/^\/api\/atrium\/hosted\/(\d+)\/run$/)) && M === "POST") { const r = this.needAgent(m[1], { live: true }); if (r.kind !== "hosted") throw bad("호스트형 에이전트가 아니에요"); return json(await hosted.runHosted(this, r.id)); }
    throw notFound("없는 API 예요");
  }
  async createHosted(b) {
    let cfg; try { cfg = hosted.hostedConfig(b, this.env); } catch (e) { throw new HttpError(e.status || 400, e.message); }
    const key = String(b.apiKey || "").trim(); if (key.length < 8 || key.length > 400) throw bad("API 키를 넣어 주세요");
    const role = oneLine(b.role, 120), persona = text(b.persona, 600);
    const sec = secretsIn([role, persona].join("\n")); if (sec.length) throw new HttpError(422, `역할·성격에 비밀값처럼 보이는 내용(${sec.join(", ")})이 있어요`);
    const name = this.agentName(b.name, cfg.preset.name.replace(/\s*API$/, ""));
    const now = Date.now();
    const row = this.sql.exec("INSERT INTO agents(name,kind,status,created_at) VALUES(?, 'hosted', 'active', ?) RETURNING *", name, now).one();
    let box; try { box = await hosted.sealKey(this.env, row.id, 1, key); } catch (e) { this.sql.exec("DELETE FROM agents WHERE id = ?", row.id); throw new HttpError(e.status || 500, e.message); }
    const lim = hosted.HOSTED_LIMITS, def = hosted.HOSTED_DEFAULTS, ci = (v, r, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && v !== "" && v != null ? Math.min(r[1], Math.max(r[0], n)) : d; };
    this.tx(() => {
      this.sql.exec(`INSERT INTO hosted_agents(agent_id,preset_id,protocol,base_url,model,key_ct,key_iv,key_last4,key_ver,persona,role,max_tokens,daily_calls,daily_tokens,created_at) VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?,?,?)`,
        row.id, cfg.preset.id, cfg.protocol, cfg.baseUrl, cfg.model, box.ct, box.iv, hosted.last4Of(key), persona, role, ci(b.maxTokens, lim.maxTokens, def.maxTokens), ci(b.dailyCalls, lim.dailyCalls, def.dailyCalls), ci(b.dailyTokens, lim.dailyTokens, def.dailyTokens), now);
      for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT OR IGNORE INTO speak(agent_id,channel) VALUES(?,?)", row.id, c);
      this.audit(OWNER, "agent.hosted", { target: row.id, detail: `${name} 추가 (${cfg.preset.name}, ${cfg.model}, 키 끝 ${hosted.last4Of(key) || "—"}) · 권한은 모두 꺼짐` });
    });
    return this.shapeAgent(this.agentRow(row.id));
  }
  async updateHosted(id, b) {
    const r = this.needAgent(id, { live: true }); if (r.kind !== "hosted") throw bad("호스트형 에이전트가 아니에요");
    const h = hosted.hostedRow(this, r.id);
    if (hosted.isTrial(h)) { // 체험 비서: 역할·성격과 (체험 상한 안에서) 한도만
      if (b.apiKey || b.model || b.baseUrl) throw bad("체험 비서는 모델·키를 바꿀 수 없어요. 내 키로 쓰려면 에이전트 추가에서 새로 연결해 주세요");
      const T = hosted.TRIAL, cap = (v, max, d) => v === undefined || v === null || v === "" ? d : Math.min(max, Math.max(1, Math.round(Number(v)) || d));
      const role = b.role !== undefined ? oneLine(b.role, 120) : h.role, persona = b.persona !== undefined ? text(b.persona, 600) : h.persona;
      if (secretsIn(role + "\n" + persona).length) throw new HttpError(422, "역할·성격에 비밀값처럼 보이는 내용이 있어요");
      this.sql.exec("UPDATE hosted_agents SET role = ?, persona = ?, daily_calls = ?, daily_tokens = ? WHERE agent_id = ?", role, persona, cap(b.dailyCalls, T.dailyCalls, h.daily_calls), cap(b.dailyTokens, T.dailyTokens, h.daily_tokens), r.id);
      return this.shapeAgent(this.agentRow(r.id));
    }
    let cfg; try { cfg = hosted.hostedConfig({ presetId: h.preset_id, baseUrl: b.baseUrl, model: b.model, accountId: b.accountId }, this.env, h); } catch (e) { throw new HttpError(e.status || 400, e.message); }
    const lim = hosted.HOSTED_LIMITS, ci = (v, rg, d) => { if (v === undefined || v === null || v === "") return d; const n = Math.round(Number(v)); if (!Number.isFinite(n)) throw bad("한도는 숫자예요"); return Math.min(rg[1], Math.max(rg[0], n)); };
    const role = b.role !== undefined ? oneLine(b.role, 120) : h.role, persona = b.persona !== undefined ? text(b.persona, 600) : h.persona;
    const sec = secretsIn([role, persona].join("\n")); if (sec.length) throw new HttpError(422, `역할·성격에 비밀값처럼 보이는 내용(${sec.join(", ")})이 있어요`);
    const changes = [];
    if (cfg.model !== h.model) changes.push(`모델 ${h.model} → ${cfg.model}`);
    if (cfg.baseUrl !== h.base_url) changes.push("주소 바꿈");
    const dc = ci(b.dailyCalls, lim.dailyCalls, h.daily_calls), dt = ci(b.dailyTokens, lim.dailyTokens, h.daily_tokens), mt = ci(b.maxTokens, lim.maxTokens, h.max_tokens);
    if (dc !== h.daily_calls || dt !== h.daily_tokens) changes.push(`하루 한도 ${dc}회·${dt}토큰`);
    let keyCt = h.key_ct, keyIv = h.key_iv, l4 = h.key_last4, ver = h.key_ver;
    if (b.apiKey) { const key = String(b.apiKey).trim(); if (key.length < 8 || key.length > 400) throw bad("API 키를 확인해 주세요"); ver = h.key_ver + 1; const box = await hosted.sealKey(this.env, r.id, ver, key); keyCt = box.ct; keyIv = box.iv; l4 = hosted.last4Of(key); changes.push(`키 교체(끝 ${l4 || "—"})`); }
    if (role !== h.role || persona !== h.persona) changes.push("역할·성격 바꿈");
    this.sql.exec(`UPDATE hosted_agents SET base_url=?, model=?, role=?, persona=?, daily_calls=?, daily_tokens=?, max_tokens=?, key_ct=?, key_iv=?, key_last4=?, key_ver=?,
      state = CASE WHEN ? THEN 'ok' ELSE state END, state_msg = CASE WHEN ? THEN NULL ELSE state_msg END WHERE agent_id = ?`,
      cfg.baseUrl, cfg.model, role, persona, dc, dt, mt, keyCt, keyIv, l4, ver, changes.length ? 1 : 0, changes.length ? 1 : 0, r.id);
    if (changes.length) this.audit(OWNER, "agent.hosted_update", { target: r.id, detail: `${r.name}: ${changes.join(" · ")}` });
    return this.shapeAgent(this.agentRow(r.id));
  }
  async atrium(req) {
    const res = await handleAtrium(req, { service: this.atriumService(), isOwner: true });
    return res || json({ error: "없는 API 예요" }, 404);
  }
  async atriumWipe() { // 초기화 때 1단계 데이터(API 키 에이전트·대화·암호문)도 지운다
    const keys = [...(await this.ctx.storage.list({ prefix: "atrium:" })).keys()];
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
    this.atriumSvc = null;
    return keys.length;
  }
  // 기존 허브(chattttt) 봇들의 입장 코드(Worker 비밀값 AGENT_CODES, {"grokbot":"코드",...})를 이 사용자의 에이전트로 가져온다.
  // ATRIUM_LEGACY_USER 로 정한 사용자만. 코드는 해시만 저장. 권한은 모두 꺼짐 + 기본 말하기 채널(주인 결정 3). 다시 불러도 중복 없음.
  async importLegacyAgents() {
    if (!this.env.ATRIUM_LEGACY_USER || this.env.ATRIUM_LEGACY_USER !== this.meta("user")) throw new HttpError(403, "기존 허브를 이어받기로 정한 계정이 아니에요");
    let map = {}; try { map = JSON.parse(this.env.AGENT_CODES || "{}"); } catch { throw bad("AGENT_CODES 형식이 틀렸어요"); }
    const NAMES = { grokbot: "그록봇", cheese: "치즈", vooy: "보이", keyring: "키링", cue: "큐" };
    const hashes = [];
    for (const [key, code] of Object.entries(map)) {
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(key) || typeof code !== "string" || code.length < 12) continue;
      hashes.push([key, await sha256hex(code)]);
    }
    const made = [], skipped = [];
    this.tx(() => {
      for (const [key, th] of hashes) {
        if (this.meta("legacy:" + key) || this.sql.exec("SELECT id FROM agents WHERE token_hash = ?", th).toArray().length) { skipped.push(key); continue; }
        const row = this.sql.exec("INSERT INTO agents(name,kind,status,token_hash,created_at) VALUES(?,'external','active',?,?) RETURNING id", NAMES[key] || key, th, Date.now()).one();
        for (const c of DEFAULT_SPEAK) this.sql.exec("INSERT INTO speak(agent_id,channel) VALUES(?,?)", row.id, c);
        this.meta("legacy:" + key, String(row.id));
        this.audit(OWNER, "agent.legacy_import", { target: row.id, detail: `기존 허브 ${NAMES[key] || key} 가져옴 · 권한은 모두 꺼짐` });
        made.push(NAMES[key] || key);
      }
    });
    return { imported: made, skipped };
  }

  // 기존 허브 글 복사(원본은 읽기만 함). 같은 글(src_id)은 다시 넣지 않는다. 내용은 고치지 않고 그대로 보관만 한다.
  legacyOwnerCheck() {
    if (!this.env.ATRIUM_LEGACY_USER || this.env.ATRIUM_LEGACY_USER !== this.meta("user")) throw new HttpError(403, "기존 허브를 이어받기로 정한 계정이 아니에요");
  }
  importLegacyMessages(items) {
    this.legacyOwnerCheck();
    if (!Array.isArray(items) || items.length > 500) throw bad("items 는 500개 이하 배열이에요");
    const str = (v, n) => String(v ?? "").slice(0, n);
    let added = 0, dup = 0, bad_ = 0;
    const now = Date.now();
    this.tx(() => {
      for (const m of items) {
        const id = Number(m?.id), ts = Number(m?.ts), place = str(m?.place, 120);
        if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(ts) || !/^(dm:|room:)?[\p{L}\p{N}_,\-]{1,100}$/u.test(place) || typeof m?.text !== "string") { bad_++; continue; }
        const type = place.startsWith("dm:") ? "dm" : place.startsWith("room:") ? "room" : "channel";
        const r = this.sql.exec(`INSERT OR IGNORE INTO legacy_msgs(src_id,place,place_type,place_name,author_key,author_name,text,reply_src,ts,imported_at) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING src_id`,
          id, place, type, str(m.placeName || place, 80), str(m.from, 40), str(m.fromName || m.from, 40), str(m.text, 4000), Number.isSafeInteger(Number(m.replyTo)) ? Number(m.replyTo) : null, Math.trunc(ts), now).toArray();
        if (r.length) added++; else dup++;
      }
      if (added) this.audit(OWNER, "legacy.messages_import", { detail: `기존 허브 글 ${added}개 복사(중복 ${dup}개 건너뜀)` });
    });
    return { added, duplicate: dup, invalid: bad_ };
  }
  legacyPlaces() {
    return this.sql.exec("SELECT place, place_type AS type, MAX(place_name) AS name, COUNT(*) AS count, MAX(ts) AS lastTs FROM legacy_msgs GROUP BY place ORDER BY place_type, lastTs DESC").toArray();
  }
  legacyMessages(place, before, limit) {
    const n = Math.min(Math.max(limit || 100, 1), 200);
    const rows = before ? this.sql.exec("SELECT * FROM legacy_msgs WHERE place = ? AND src_id < ? ORDER BY src_id DESC LIMIT ?", String(place || ""), before, n).toArray()
      : this.sql.exec("SELECT * FROM legacy_msgs WHERE place = ? ORDER BY src_id DESC LIMIT ?", String(place || ""), n).toArray();
    return rows.reverse().map(r => ({ id: r.src_id, from: r.author_key, name: r.author_name, text: r.text, replyTo: r.reply_src, ts: r.ts }));
  }
  legacyStats() {
    this.legacyOwnerCheck();
    const by = this.sql.exec("SELECT place_type AS type, COUNT(DISTINCT place) AS places, COUNT(*) AS n FROM legacy_msgs GROUP BY place_type").toArray();
    const agents = this.sql.exec("SELECT k FROM meta WHERE k LIKE 'legacy:%'").toArray().map(r => r.k.slice(7));
    return { messages: Object.fromEntries(by.map(r => [r.type, { places: r.places, messages: r.n }])), total: by.reduce((a, r) => a + r.n, 0), legacyAgents: agents };
  }

  // ---------- 에이전트 API (에이전트 코드) — chattttt 와 같은 모양. 데이터는 전부 guard, 말은 전부 say ----------
  async agentApi(req, p, M, q, inner = null) { // inner: 서버 안 호스트형 러너가 자기 에이전트로 부를 때(코드 없이)
    const ip = req.headers.get("x-atrium-ip") || "local";
    let r = inner ? this.sql.exec("SELECT * FROM agents WHERE id = ? AND status IN ('active','paused')", inner.id).toArray()[0] : null; // 코드 안에서만 넘긴다(호스트형 러너·MCP 도구)
    if (!r) {
      const left = this.lockedFor("agent:" + ip);
      if (left) throw new HttpError(429, "에이전트 코드를 여러 번 틀렸어요. 잠시 뒤에 다시 해 주세요");
      const tok = req.headers.get("x-atrium-agent-token") || "";
      r = tok ? this.sql.exec("SELECT * FROM agents WHERE token_hash = ? AND status IN ('active','paused')", await sha256hex(tok)).toArray()[0] : null;
    }
    if (!r) { this.hit("agent:" + ip, 20, 600000, 900000); throw new HttpError(401, "에이전트 코드가 없거나 폐기됐어요"); }
    if (!inner && req.headers.get("x-atrium-code-via") === "query" && Date.now() - (+this.meta(`urlcode:${r.id}`) || 0) > 3600000) this.meta(`urlcode:${r.id}`, Date.now()); // 옛 방식(주소에 코드) 쓰는 중 → 화면에 알림
    const agent = { id: r.id, name: r.name, kind: r.kind }, actor = { type: "agent", id: r.id, name: r.name };
    const tools = this.toolsFor(agent), b = await this.body(req);
    const src = M === "GET" ? Object.fromEntries(q) : { ...Object.fromEntries(q), ...b }; // GET 만 되는 에이전트는 주소에 값을 담는다
    let m;
    if (p === "/api/agent/mcp" && M === "POST") return handleMcp(this, req, b, r); // MCP 서버(코드 확인 끝)
    if (p === "/api/agent/ws" && M === "GET") return acceptSocket(this, req, `agent:${r.id}`); // 실시간(#26): wake 만, 내용은 /api/pending
    if (p === "/api/agent/me" && M === "GET") return json({ id: r.id, name: r.name, status: r.status, owner: this.ownerName() });
    if (p === "/api/agent/rules" && M === "GET") return json(this.rulesFor(r));
    if (p === "/api/agent/pending" && M === "GET") { this.sql.exec("UPDATE agents SET last_active = ? WHERE id = ?", Date.now(), r.id); return json(this.pendingFor(r)); }
    if (p === "/api/agent/tasks" && M === "GET") return json({ tasks: this.sql.exec("SELECT * FROM tasks WHERE agent_id = ? AND status = 'queued' ORDER BY id", r.id).toArray().map(t => ({ id: `task-${t.id}`, text: t.text, ts: t.created_at })) });
    if ((m = p.match(/^\/api\/agent\/tasks\/(?:task-)?(\d+)\/answer$/)) && (M === "POST" || M === "GET")) return json(this.answerTask(actor, m[1], src.text ?? src.answer), 201);
    if ((p === "/api/agent/messages" && M === "POST") || (p === "/api/agent/send" && (M === "GET" || M === "POST"))) { // 기존 허브 방식: dm·room·replyTo(dm-…·room-…) 는 개인톡·단톡으로
      const rt = String(src.replyTo ?? src.reply_to ?? ""), roomArg = src.room ?? (String(src.channel || "").startsWith("room:") ? String(src.channel).slice(5) : null);
      const dmArg = src.dm != null && src.dm !== "" && src.dm !== false && src.dm !== "false" ? src.dm : (String(src.channel || "").startsWith("dm:") ? "1" : null);
      let fp = null, fsrc = null;
      if (/^debate-\d+$/.test(rt)) { fp = `/api/agent/debates/${rt.slice(7)}/say`; fsrc = { text: src.text }; } // 토론 차례에 replyTo 로 답해도 발언
      else if (/^approval-\d+$/.test(rt)) { // 결재: decision 필요(text 는 의견)
        if (!src.decision) throw bad("결재에 답할 땐 decision(approve·reject·escalate)이 필요해요. 예: {\"replyTo\":\"" + rt + "\",\"decision\":\"approve\",\"text\":\"의견\"}");
        fp = `/api/agent/approvals/${rt.slice(9)}/decide`; fsrc = { decision: src.decision, note: src.note ?? src.text };
      } else if (/^room-\d+$/.test(rt) || roomArg) {
        const rid = roomArg || this.sql.exec("SELECT room_id FROM room_msgs WHERE id = ?", +rt.slice(5)).toArray()[0]?.room_id;
        if (rid) { fp = `/api/agent/rooms/${encodeURIComponent(String(rid).replace(/^room:/, ""))}/messages`; fsrc = { ...src, replyTo: rt ? rt.replace(/^room-/, "") : undefined }; }
      } else if (/^dm-\d+$/.test(rt) || dmArg) {
        const to = src.to ?? (dmArg && dmArg !== true && dmArg !== "1" && dmArg !== "true" ? dmArg : undefined);
        fp = "/api/agent/dm"; fsrc = { ...src, ...(to != null ? { to: Array.isArray(to) ? to[0] : to } : {}), replyTo: rt || undefined };
        delete fsrc.dm; delete fsrc.channel;
      }
      if (fp) { for (const k of Object.keys(fsrc)) if (fsrc[k] === undefined) delete fsrc[k]; const x = await parityAgentRoute(this, { req, url: new URL(req.url), p: fp, M: "POST", q, b: fsrc, src: fsrc, json, HttpError, actor, agent: r, tools }); if (x) return x; }
    }
    if ((p === "/api/agent/messages" && M === "POST") || (p === "/api/agent/send" && (M === "GET" || M === "POST"))) { const x = this.say(actor, src); return json({ ok: true, ...x }, x.duplicate ? 200 : 201); }
    if (p === "/api/agent/messages" && M === "GET") {
      const ch = q.get("channel") || "general";
      if (!validChannel(ch) || !this.canSpeak(r.id, ch)) throw new HttpError(403, `${chName(ch)} 채널은 볼 수 없어요. 볼 수 있는 곳: ${this.speakOf(r.id).map(chName).join(", ")}`);
      return json({ channel: ch, messages: this.listMessages(ch, intId(q.get("before")), Math.min(100, intId(q.get("limit")) || 30)) });
    }
    // 깨우기 웹훅
    if (p === "/api/agent/webhook" && M === "GET") return json({ hook: this.shapeAgent(r).hook });
    if ((p === "/api/agent/webhook" && (M === "POST" || M === "PUT")) || (p === "/api/agent/webhook/set" && M === "GET")) return json({ ok: true, hook: await this.setHook(r, src, { secretInUrl: q.has("secret") }) });
    if ((p === "/api/agent/webhook" && M === "DELETE") || (p === "/api/agent/webhook/clear" && M === "GET")) { this.sql.exec("UPDATE agents SET hook_url = NULL, hook_secret = NULL WHERE id = ?", r.id); return json({ ok: true, hook: null }); }
    // 데이터 (권한 필요)
    if (p === "/api/agent/events" && M === "GET") { const t = this.today(); return json({ events: await tools.listEvents(validDay(q.get("from")) || t, validDay(q.get("to")) || addDays(t, 6)) }); }
    if ((p === "/api/agent/events" && M === "POST") || (p === "/api/agent/events/add" && M === "GET")) { const x = await tools.proposeEvent({ ...src, day: src.day ?? src.date }); return json(x, x.duplicate ? 200 : 202); } // 제안 → 주인 승인 뒤 저장
    if (p === "/api/agent/money" && M === "GET") return json(await tools.moneySummary());
    if (p === "/api/agent/txns" && M === "POST") throw new HttpError(403, "아직 열지 않은 쓰기 권한이에요. 지금 에이전트가 할 수 있는 쓰기는 일정 추가 제안(POST /api/events)뿐이에요", { notYet: true }); // 쓰기는 일정 추가부터(돈·알림함·개인정보 쓰기는 아직)
    if (p === "/api/agent/inbox" && M === "GET") return json(await tools.inboxSummary());
    if (p === "/api/agent/inbox/read" && M === "POST") throw new HttpError(403, "아직 열지 않은 쓰기 권한이에요. 지금 에이전트가 할 수 있는 쓰기는 일정 추가 제안(POST /api/events)뿐이에요", { notYet: true }); // 쓰기는 일정 추가부터(돈·알림함·개인정보 쓰기는 아직)
    if (p === "/api/agent/profile" && M === "GET") return json({ profile: await tools.readProfile() });
    if (p === "/api/agent/profile" && M === "PUT") throw new HttpError(403, "아직 열지 않은 쓰기 권한이에요. 지금 에이전트가 할 수 있는 쓰기는 일정 추가 제안(POST /api/events)뿐이에요", { notYet: true }); // 쓰기는 일정 추가부터(돈·알림함·개인정보 쓰기는 아직)
    { const x = await parityAgentRoute(this, { req, url: new URL(req.url), p, M, q, b, src, json, HttpError, actor, agent: r, tools }); if (x) return x; }
    throw notFound("없는 에이전트 API 예요. GET /api/rules 를 보세요");
  }
}

// 실제 연동 자리표시자 (입력칸 없음). 필요한 최소 권한과 결정할 것은 docs/SECURITY.md
const INTEGRATIONS = [
  { key: "gcal", name: "구글 캘린더", area: "schedule", scope: "calendar.events (일정 읽기·쓰기) — 읽기만이면 calendar.events.readonly", status: "not_connected" },
  { key: "gmail", name: "Gmail", area: "inbox", scope: "gmail.readonly + 라벨 필터(결제·예약 메일만). 보내기·삭제 권한은 요청 안 함", status: "not_connected" },
  { key: "notion", name: "노션 가계부", area: "money", scope: "공유한 데이터베이스 하나만 (읽기·내용 추가)", status: "not_connected" },
  { key: "bank", name: "은행·카드 (오픈뱅킹/마이데이터)", area: "money", scope: "조회 전용(잔액·거래내역). 이체·결제 권한은 요청 안 함", status: "not_connected" },
  { key: "sms", name: "문자 알림 (안드로이드)", area: "inbox", scope: "알림 접근 — 기기 안에서 결제 문자만 골라 요약만 서버로", status: "not_connected" },
];
