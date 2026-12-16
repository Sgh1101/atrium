// Atrium 웹 데모: 브라우저 안의 가짜 서버.
// 실제 앱 화면(public/)은 그대로 두고, 화면이 부르는 /api/* 를 여기서 대신 답한다. 바깥으로는 아무 요청도 보내지 않는다.
// - 규칙 비서(일정·가계부·보안)의 답, 권한 검사, 비밀값·주제 규칙, 테스트 알림 분류는 서버 코드(src/)를 그대로 복사해 쓴다(build.mjs).
// - 체험 비서(아라·모리)와 API 키 비서의 답만 미리 쓴 예시(replies.js)로 바꾼다. 실제 앱은 이 자리에서 AI 를 부른다.
// - 데이터는 이 브라우저의 localStorage 에만 저장된다. 처음 데이터는 로컬 서버를 녹화한 것(fixtures.js, record.mjs).
import FIX from "./fixtures.js";
import { respond, TEMPLATES, EXAMPLES, kindInfo, validKind } from "./srv/agents.js";
import { AREAS, MODES, permName, PermissionDenied } from "./srv/perm.js";
import { secretsIn, topicsOf, TOPICS, CHANNELS as CH_INFO } from "./srv/channels.js";
import { CHANNELS as INBOX_CH, INBOX_CATS, classify, nextTestItem } from "./srv/inbox.js";
import { addDays, kstDay, whenText, extractEvents, guessEventCat, EVENT_CATS, sameEvent, monthStart, monthEnd, validDay, validTime } from "./srv/lib/time.js";
import { parseWon, txnKind, KIND_NAME, CATS, draftFromPayment, guessCat } from "./srv/lib/money.js";
import { trialReply, hostedReply, debateLine, debateConclusion } from "./replies.js";
import { initFriends, friendsRoute } from "./friends.js";

export const DEMO_LOGIN = "demo", DEMO_PASSWORD = "atrium1234";
const KEY = "atrium-demo-v1";
const realFetch = window.fetch.bind(window);

// ---------- 녹화 데이터 → 오늘 날짜로 옮기기 ----------
const REC_HOME = FIX.get["/api/home"];
const SHIFT_DAYS = Math.round((Date.parse(kstDay(Date.now())) - Date.parse(REC_HOME.today)) / 86400000);
const SHIFT_MS = Date.now() - REC_HOME.now;
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
function shift(x) {
  if (Array.isArray(x)) return x.map(shift);
  if (x && typeof x === "object") { const o = {}; for (const [k, v] of Object.entries(x)) o[k] = shift(v); return o; }
  if (isDay(x)) return addDays(x, SHIFT_DAYS);
  if (typeof x === "number" && x > 1.6e12 && x < 2.2e12) return x + SHIFT_MS;
  return x;
}
const G = (p) => shift(structuredClone(FIX.get[p] ?? FIX.extra[p]));
const findGet = (prefix) => { const k = Object.keys(FIX.get).find(k => k.startsWith(prefix)); return k ? G(k) : null; };

function initState() {
  const evs = findGet("/api/events?from=");
  const txAll = G("/api/txns?from=2000-01-01&to=2100-12-31")?.txns || [];
  const txDraft = G("/api/txns?from=2000-01-01&to=2100-12-31&status=draft")?.txns || [];
  const ch = G("/api/channels");
  const rooms = G("/api/rooms").rooms;
  const s = {
    v: 2, signedIn: false,
    user: { ...G("/api/auth/session").user, name: "체험 사용자", login: DEMO_LOGIN },
    agents: G("/api/agents").agents,
    topics: ch.topics, channelInfo: ch.channels.map(({ key, name, desc }) => ({ key, name, desc })),
    msgs: G("/api/messages?channel=general").messages, read: {},
    events: [...evs.events, ...(evs.drafts || [])],
    txns: [...txAll, ...txDraft.filter(d => !txAll.some(t => t.id === d.id))],
    accounts: G("/api/money").accounts.map(({ id, name, type, opening }) => ({ id, name, type, opening })),
    inbox: G("/api/inbox").items,
    audit: G("/api/audit?limit=60").items,
    tasks: [], rooms, roomMsgs: Object.fromEntries(rooms.map(r => [r.id, r.id === "approval" ? (G("/api/rooms/approval/messages")?.messages || []) : []])), roomRead: {},
    dms: {}, dmRead: {}, debates: [], approvals: [], profile: G("/api/profile"), holidaysOn: true, ackd: [],
    inboxN: 0, seq: {},
  };
  const max = (a) => a.reduce((m, x) => Math.max(m, +x.id || 0), 0);
  s.fr = initFriends(G, FIX, s.events);
  s.seq = { fr: Object.values(s.fr.frMsgs).flat().reduce((m, x) => Math.max(m, x.id), 0), msg: max(s.msgs), ev: max(s.events), tx: max(s.txns), in: max(s.inbox), au: max(s.audit), task: 0, dm: 0, rm: 0, db: 0, agent: max(s.agents), acc: max(s.accounts) };
  return s;
}
let S;
try { S = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { S = null; }
if (!S || S.v !== 2) S = initState(); // v2: 친구 추가
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };
export function resetDemo({ keepLogin = true } = {}) { const was = S.signedIn; S = initState(); S.signedIn = keepLogin && was; save(); }
window.atriumDemoReset = () => { resetDemo({ keepLogin: false }); location.reload(); };

// ---------- 도우미 ----------
class HttpError extends Error { constructor(status, msg, extra = {}) { super(msg); this.status = status; this.extra = extra; } }
const bad = (m, x) => new HttpError(400, m, x), nf = (m = "찾을 수 없어요") => new HttpError(404, m);
const now = () => Date.now(), today = () => kstDay(now());
const nid = (k) => (S.seq[k] = (S.seq[k] || 0) + 1);
const owner = () => S.user.name;
const agentById = (id) => S.agents.find(a => a.id === +id);
const needAgent = (id, { live = false } = {}) => { const a = agentById(id); if (!a || (live && a.status === "disconnected")) throw nf("없는 에이전트예요"); return a; };
const isHosted = (a) => a?.kind === "hosted";
const chName = (k) => CH_INFO[k]?.name || k;
const STATUS_NAME = { active: "연결됨", paused: "일시정지", pending: "연결 기다리는 중", disconnected: "연결 해제" };
const later = (ms, fn) => setTimeout(() => { try { fn(); } catch (e) { console.error(e); } save(); }, ms);
function changed(...what) { window.dispatchEvent(new CustomEvent("atrium:changed", { detail: what })); }
function rerender(re) { if (re.test(location.hash) && !document.querySelector("dialog[open]") && !document.activeElement?.matches?.("textarea,input")) window.Atrium?.route(); }
const hint = (t, ms = 6000) => setTimeout(() => window.Atrium?.toast(t, { ms }), 300);

function audit(actor, action, o = {}) {
  const a = actor === "owner" ? { actor: "owner", actorId: null, actorName: "나" } : actor === "system" ? { actor: "system", actorId: null, actorName: "Atrium" } : { actor: "agent", actorId: actor.id, actorName: actor.name };
  S.audit.unshift({ id: nid("au"), ts: now(), ...a, action, area: o.area || null, areaName: o.area ? AREAS[o.area]?.name || null : null, target: o.target != null ? String(o.target) : null, result: o.result || "ok", detail: o.detail || "", ...("before" in o ? { before: o.before, after: o.after } : {}), ...(o.approvedBy ? { approvedBy: o.approvedBy } : {}) });
  if (S.audit.length > 400) S.audit.length = 400;
}

// ---------- 에이전트 ----------
function shapeAgent(a) {
  const tasks = S.tasks.filter(t => t.agentId === a.id);
  const since = now() - 86400000;
  return { ...a, statusName: STATUS_NAME[a.status] || a.status, taskCount: tasks.length, queued: tasks.filter(t => t.status === "queued").length,
    blocked24h: S.audit.filter(x => x.actorId === a.id && x.action === "message.blocked" && x.ts > since).length,
    hosted: a.hosted ? { ...a.hosted, usage: usageOf(a) } : null };
}
function usageOf(a) { const u = a.hosted?.usage; return u && u.day === today() ? u : { day: today(), calls: 0, tokens: 0 }; }
const hasGrant = (a, area, mode) => a.grants.some(g => g.area === area && g.mode === mode);
function guard(a, area, mode, what) {
  const reason = a.status === "disconnected" || a.status === "pending" ? "disconnected" : a.status === "paused" ? "paused" : null;
  const ok = !reason && hasGrant(a, area, mode);
  audit(a, `${area}.${mode}`, { area, result: ok ? "ok" : "denied", detail: what || permName(area, mode) });
  if (ok) a.lastActive = now();
  if (!ok) throw new PermissionDenied(area, mode, reason);
}
function newAgent(kind, name, extra = {}) {
  const k = kindInfo(kind);
  const a = { id: nid("agent"), name: String(name || k.name).trim().slice(0, 30) || k.name, kind, kindName: k.name, desc: k.desc, external: kind === "external" || kind === "hosted", hosted: null,
    handles: k.handles, examples: k.handles.flatMap(h => EXAMPLES[h] || []), status: "active", grants: [], speak: ["alerts", "general", "security"], createdAt: now(), lastActive: null, endedAt: null,
    connectExpires: null, replaces: null, replacedBy: null, hook: null, codeInUrlAt: null, codeInUrlUntil: "2027-03-01", ...extra };
  S.agents.push(a);
  return a;
}

// ---------- 일정 ----------
function shapeEvent(e) {
  const category = e.category && EVENT_CATS[e.category] ? e.category : guessEventCat(e.title, e.location || "");
  return { ...e, category, categoryName: EVENT_CATS[category] || "기타", when: whenText(e) };
}
function eventInput(b, cur = {}) {
  const pick = (k) => b[k] !== undefined ? b[k] : cur[k];
  const title = String(pick("title") ?? "").replace(/\s+/g, " ").trim().slice(0, 100); if (!title) throw bad("일정 이름을 적어 주세요");
  const day = validDay(pick("day")); if (!day) throw bad("날짜를 확인해 주세요");
  const time = pick("time") ? validTime(pick("time")) : null, endTime = pick("endTime") && time ? validTime(pick("endTime")) : null;
  const rm = pick("remindMin");
  return { title, day, time, endTime, location: String(pick("location") ?? "").slice(0, 100), note: String(pick("note") ?? "").slice(0, 1000), remindMin: rm === "" || rm == null ? null : +rm };
}
function addEvent(actor, b, { status = "confirmed", inboxId = null, source } = {}) {
  const v = eventInput(b);
  if (status === "confirmed") { const same = S.events.find(e => e.status === "confirmed" && e.day === v.day && sameEvent(e, v)); if (same) return { duplicate: true, event: shapeEvent(same) }; }
  const e = shapeEvent({ id: nid("ev"), ...v, category: guessEventCat(v.title, v.location), status, source: source || (actor === "owner" ? "owner" : "agent"), createdBy: actor === "owner" ? "나" : actor.name, inboxId });
  S.events.push(e);
  return { event: e };
}
const listEvents = (from, to, drafts = false) => S.events.filter(e => e.day >= from && e.day <= to && (drafts || e.status === "confirmed"))
  .sort((a, b) => a.day.localeCompare(b.day) || (a.time ? 1 : 0) - (b.time ? 1 : 0) || String(a.time).localeCompare(String(b.time)) || a.id - b.id).map(shapeEvent);
const eventSnap = (e) => ({ title: e.title, day: e.day, time: e.time, endTime: e.endTime, location: e.location });

// ---------- 돈 ----------
const accName = (id) => S.accounts.find(a => a.id === +id)?.name || null;
function shapeTxn(t) { return { ...t, kindName: KIND_NAME[t.kind], accountName: accName(t.accountId), toAccountName: t.toAccountId ? accName(t.toAccountId) : null }; }
function accountsWithBalance() {
  return S.accounts.map(a => {
    let bal = a.opening;
    for (const t of S.txns) { if (t.status !== "posted") continue;
      if (t.kind === "in" && t.accountId === a.id) bal += t.amount;
      if (t.kind === "out" && t.accountId === a.id) bal -= t.amount;
      if (t.kind === "transfer") { if (t.accountId === a.id) bal -= t.amount; if (t.toAccountId === a.id) bal += t.amount; } }
    return { ...a, balance: bal };
  });
}
function moneySummary() {
  const t = today(), from = monthStart(t), to = monthEnd(t), month = { in: 0, out: 0 }, cats = new Map();
  for (const x of S.txns) { if (x.status !== "posted" || x.day < from || x.day > to || x.kind === "transfer") continue; month[x.kind] += x.amount;
    const k = x.kind + "|" + x.category; const c = cats.get(k) || { kind: x.kind, category: x.category, amount: 0, count: 0 }; c.amount += x.amount; c.count++; cats.set(k, c); }
  const accounts = accountsWithBalance();
  return { from, to, total: accounts.reduce((s, a) => s + a.balance, 0), accounts, month, byCategory: [...cats.values()].sort((a, b) => b.amount - a.amount), drafts: S.txns.filter(x => x.status === "draft").length, cats: CATS };
}
function txnInput(b, cur = {}) {
  const pick = (k) => b[k] !== undefined ? b[k] : cur[k];
  const kind = txnKind(pick("kind")); if (!kind) throw bad("수입·지출·이체 중에 골라 주세요");
  const amount = parseWon(pick("amount")); if (!Number.isFinite(amount) || amount <= 0) throw bad("금액을 확인해 주세요");
  const day = validDay(pick("day")) || today();
  const accountId = +pick("accountId") || S.accounts[0].id; if (!accName(accountId)) throw bad("계좌를 골라 주세요");
  const toAccountId = kind === "transfer" ? +pick("toAccountId") || null : null;
  if (kind === "transfer" && (!toAccountId || toAccountId === accountId)) throw bad("받는 계좌를 골라 주세요");
  const memo = String(pick("memo") ?? "").slice(0, 100);
  const category = kind === "transfer" ? "이체" : (pick("category") || guessCat(kind, memo));
  return { kind, amount, day, accountId, toAccountId, memo, category };
}
function addTxn(actor, b, { status = "posted", inboxId = null, source } = {}) {
  const t = shapeTxn({ id: nid("tx"), ...txnInput(b), status, source: source || (actor === "owner" ? "owner" : "agent"), createdBy: actor === "owner" ? "나" : actor.name, inboxId });
  S.txns.push(t); return t;
}

// ---------- 알림함 ----------
function shapeInbox(i) {
  const text = `${i.subject} ${i.body}`;
  return { ...i, channelName: INBOX_CH[i.channel] || i.channel, categoryName: INBOX_CATS[i.category] || "기타", canDraftTxn: !!draftFromPayment(text) && !i.draftTxn, canDraftEvent: extractEvents(text, i.ts).length > 0 && !i.draftEvent };
}
function inboxSummary() {
  const un = S.inbox.filter(i => !i.read), by = new Map();
  for (const i of un) by.set(i.category, (by.get(i.category) || 0) + 1);
  return { unread: un.length, byCategory: [...by].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, name: INBOX_CATS[key] || "기타", count })), latest: un.sort((a, b) => b.ts - a.ts).slice(0, 5).map(shapeInbox) };
}
function markAllRead(actor) { let n = 0; for (const i of S.inbox) if (!i.read) { i.read = true; n++; } audit(actor, "inbox.read_all", { area: "inbox", detail: `알림 ${n}개 읽음` }); return n; }

// ---------- 대화: 말하기 규칙 (src/app.js say() 와 같은 순서) ----------
function mentions(text, pool = S.agents.filter(a => a.status !== "disconnected")) {
  const out = [];
  for (const a of pool) { const short = a.name.replace(/\(.*\)$/, ""); if (text.includes("@" + a.name) || (short && text.includes("@" + short))) out.push(a); }
  return out;
}
function blocked(actor, why, detail, status, msg, extra = {}) {
  audit(actor === "owner" ? "owner" : actor, "message.blocked", { result: "denied", detail: `${BLOCK_LABEL[why] || why}: ${detail}` });
  throw new HttpError(status, msg, { blocked: why, ...extra });
}
const BLOCK_LABEL = { secret: "비밀값", channel: "허락 안 된 채널", topic: "주제 규칙", status: "상태", duplicate: "중복" };
const topicOn = (k) => { const t = S.topics.find(x => x.key === k); return t ? t.on : true; };
function shapeMsg(m) {
  const p = m.replyTo ? S.msgs.find(x => x.id === m.replyTo) : null;
  return { ...m, reply: p ? { id: p.id, name: p.name, text: p.text.slice(0, 80) } : null };
}
function say(actor, b) {
  const t = String(b.text ?? "").trim().slice(0, 2000); if (!t) throw bad("text(보낼 글)가 필요해요");
  const ch = b.channel || "general"; if (!CH_INFO[ch]) throw bad("없는 채널이에요");
  const sec = secretsIn(t);
  if (sec.length) blocked(actor, "secret", `${sec.join(", ")} → ${chName(ch)}`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 올리지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`);
  if (actor !== "owner") {
    const a = agentById(actor.id);
    if (!a || a.status !== "active") blocked(actor, "status", a?.status || "없음", 403, a?.status === "paused" ? "일시정지된 에이전트는 말할 수 없어요" : "연결된 에이전트만 말할 수 있어요");
    if (!a.speak.includes(ch)) blocked(actor, "channel", chName(ch), 403, `${chName(ch)} 채널에는 말할 수 없어요. 말할 수 있는 곳: ${a.speak.map(chName).join(", ") || "없음"}`, { allowed: a.speak });
    for (const tp of topicsOf(t)) {
      if (!topicOn(tp) || TOPICS[tp].channels.includes(ch)) continue;
      blocked(actor, "topic", `${TOPICS[tp].name} 이야기 → ${chName(ch)}`, 409, `${TOPICS[tp].name} 이야기는 ${TOPICS[tp].channels.map(chName).join("·")}에서만 해요.`);
    }
    const dup = S.msgs.find(m => m.channel === ch && m.agentId === a.id && m.text === t && now() - m.ts < 600000);
    if (dup) return { duplicate: true, message: shapeMsg(dup) };
    a.lastActive = now();
  }
  const to = actor === "owner" ? mentions(t).map(a => a.name) : [];
  const m = { id: nid("msg"), channel: ch, author: actor === "owner" ? "owner" : "agent", agentId: actor === "owner" ? null : actor.id, name: actor === "owner" ? owner() : actor.name, text: t, ts: now(), to, replyTo: b.replyTo || null };
  S.msgs.push(m);
  audit(actor === "owner" ? "owner" : actor, "message.post", { detail: `${chName(ch)}: ${t.slice(0, 40)}` });
  if (actor === "owner") S.read[ch] = m.id;
  return { message: shapeMsg(m) };
}

// ---------- 체험 비서·API 키 비서 답 (실제 앱: 서버가 AI 를 부름 → 데모: 예시 답) ----------
function replyCtx(a, n = 0) {
  const g = new Set(a.grants.map(x => `${x.area}.${x.mode}`)), t = today();
  return { grants: g, events: g.has("schedule.read") ? listEvents(t, addDays(t, 6)) : [], money: g.has("money.read") ? moneySummary().month : null, n };
}
function useQuota(a) {
  const u = usageOf(a); if (!a.hosted.trial) { a.hosted.usage = { ...u, calls: u.calls + 1, tokens: u.tokens + 300 }; return true; }
  if (u.calls >= a.hosted.dailyCalls) { a.hosted.state = "quota"; a.hosted.stateMsg = "오늘 체험 사용량을 다 썼어요. 내일 다시 쓰거나 내 API 키로 비서를 연결해 보세요"; return false; }
  a.hosted.usage = { ...u, calls: u.calls + 1, tokens: u.tokens + 300 }; a.hosted.lastOkAt = now(); return true;
}
const replyText = (a, text, n) => a.hosted?.trial ? trialReply(a, text, replyCtx(a, n)) : hostedReply(a, text);
/** 주인 글 뒤: 부른 비서가 답하고, 안 부르면 먼저 답한 비서 하나가 맡는다. 그 뒤 다른 체험 비서가 한 번 덧붙일 수 있다(에이전트끼리) */
function hostedResponders(pool, text) {
  const live = pool.filter(a => a.status === "active" && isHosted(a));
  const called = mentions(text, pool);
  if (called.length) {
    const rule = called.filter(a => !isHosted(a));
    if (rule.length) hint(`${rule.map(a => a.name).join(", ")}은(는) 규칙으로 답하는 비서라 대화 대신 '에이전트 → ${rule[0].name} → 일 맡기기'로 답해요. 실제 앱도 같아요.`);
    return { first: called.filter(a => live.includes(a)), follow: null };
  }
  const first = live[0], follow = live.find(a => a !== first && /모리/.test(a.name)) || null;
  return { first: first ? [first] : [], follow };
}
function afterOwnerChannel(m) {
  const pool = S.agents.filter(a => a.speak.includes(m.channel));
  const { first, follow } = hostedResponders(pool, m.text);
  let delay = 1400;
  for (const a of first) {
    later(delay, () => { if (!useQuota(a)) return; try { say(a, { channel: m.channel, text: replyText(a, m.text), replyTo: m.id }); } catch {} changed("message"); });
    delay += 1500;
  }
  if (follow && first.length && !first.includes(follow)) later(delay + 800, () => { if (!useQuota(follow)) return; try { say(follow, { channel: m.channel, text: replyText(follow, m.text, 1) }); } catch {} changed("message"); });
}

// ---------- 화면별 모양 ----------
function channelsState() {
  return S.channelInfo.map(c => {
    const list = S.msgs.filter(m => m.channel === c.key);
    return { ...c, unread: list.filter(m => m.author !== "owner" && m.id > (S.read[c.key] || 0)).length, lastAt: list.at(-1)?.ts || null,
      speakers: S.agents.filter(a => a.status !== "disconnected" && a.speak.includes(c.key)).map(a => ({ id: a.id, name: a.name })),
      onlyTopics: S.topics.filter(t => t.on && t.channels.includes(c.key)).map(t => t.name) };
  });
}
function home() {
  const t = today(), inb = inboxSummary(), ms = moneySummary();
  return { today: t, now: now(), name: owner(), demo: true, events: listEvents(t, addDays(t, 6)), reminders: [],
    drafts: { events: S.events.filter(e => e.status === "draft").length, txns: S.txns.filter(x => x.status === "draft").length },
    money: { total: ms.total, month: ms.month }, inbox: { unread: inb.unread, byCategory: inb.byCategory },
    channels: channelsState().map(({ key, name, unread }) => ({ key, name, unread })),
    security: S.msgs.filter(m => m.channel === "security").slice(-3).reverse(), agents: S.agents.map(shapeAgent),
    tasks: S.tasks.slice(-5).reverse(), denied24h: S.audit.filter(x => x.result === "denied" && x.action !== "message.blocked" && x.ts > now() - 86400000).length };
}

// ---------- 단톡 · 개인톡 ----------
function shapeRoom(r) {
  const list = S.roomMsgs[r.id] || [];
  const members = r.fixed ? S.agents.filter(a => a.status === "active" || a.status === "paused").map(a => ({ id: a.id, name: a.name, status: a.status }))
    : r.members.map(m => ({ ...m, status: agentById(m.id)?.status || "disconnected" })).filter(m => m.status !== "disconnected");
  return { ...r, members, count: list.length, lastAt: list.at(-1)?.ts || null, unread: list.filter(m => m.author !== "owner" && m.id > (S.roomRead[r.id] || 0)).length, createdBy: { type: "owner", id: null, name: owner() } };
}
function roomPost(r, actor, text, replyTo = null) {
  const m = { id: nid("rm"), room: r.id, author: actor === "owner" ? "owner" : "agent", agentId: actor === "owner" ? null : actor.id, name: actor === "owner" ? owner() : actor.name, text, ts: now(),
    to: actor === "owner" ? mentions(text, shapeRoom(r).members.map(x => agentById(x.id))).map(a => a.name) : [], replyTo, reply: null, replyWhere: { type: "room", id: r.id } };
  (S.roomMsgs[r.id] ||= []).push(m); return m;
}
const dmKey = (id) => String(id);
function dmMsg(agent, author, text) {
  const id = nid("dm"), mine = author === "owner";
  return { id, ref: `dm-${id}`, type: "dm", dm: true, channel: `dm:a${agent.id},owner`, author, agentId: mine ? null : agent.id, name: mine ? owner() : agent.name, to: [mine ? agent.name : owner()], toKey: mine ? agent.id : "owner",
    text, ts: now(), replyTo: null, reply: null, replyWhere: { type: "dm", id: agent.id, name: agent.name } };
}
function dmList() {
  const conversations = Object.entries(S.dms).filter(([, l]) => l.length).map(([k, l]) => {
    const a = agentById(k); const last = l.at(-1);
    return { pair: `a${k},owner`, mine: true, with: { key: +k, name: a?.name || "?" }, members: [{ key: +k, name: a?.name }, { key: "owner", name: owner() }], unread: l.filter(m => m.author !== "owner" && m.id > (S.dmRead[k] || 0)).length,
      last: { name: last.name, text: last.text.slice(0, 80) }, lastTs: last.ts, count: l.length };
  }).sort((a, b) => b.lastTs - a.lastTs);
  return { conversations, agents: S.agents.filter(a => a.status === "active" || a.status === "paused").map(a => ({ id: a.id, name: a.name, status: a.status, aliases: a.aliases || [] })) };
}

// ---------- 토론 (대본: 실제 앱은 사회자가 차례를 주고 각 비서가 AI 로 발언) ----------
const DB_STATUS = { running: "진행 중", paused: "일시정지", judging: "결론 쓰는 중", done: "끝", stopped: "멈춤" };
const ROUND_NAME = (r, n) => r === 1 ? "입론" : r === n ? "최종 반론" : "반론";
const side = (d, id) => d.pro.some(x => x.agentId === id) ? ["pro", "찬성"] : ["con", "반대"];
function shapeDebate(d) {
  const sp = d.status === "judging" ? { ...d.judge, side: "judge", sideName: "판정" } : d.order[d.turn] ? { ...d.order[d.turn], side: side(d, d.order[d.turn].agentId)[0], sideName: side(d, d.order[d.turn].agentId)[1] } : null;
  const left = d.deadline ? Math.max(0, d.deadline - now()) : 0;
  return { ...d, statusName: DB_STATUS[d.status], roundName: d.status === "judging" || d.status === "done" ? "결론" : ROUND_NAME(d.round, d.rounds), speaker: ["running", "paused", "judging"].includes(d.status) ? sp : null,
    leftMs: d.status === "paused" ? d.pausedLeft : left, howTo: "데모에서는 비서들이 차례대로 예시 발언을 해요. 실제 앱에서는 각 비서가 자기 AI 로 발언해요." };
}
function dbLine(d, kind, author, a, text, extra = {}) { d.transcript.push({ id: d.transcript.length + 1, kind, author, agentId: a?.agentId ?? null, name: a?.name || (author === "owner" ? owner() : "사회자"), side: extra.side || null, sideName: extra.sideName || "", round: extra.round ?? null, text, ts: now() }); }
function debateStep(id) {
  const d = S.debates.find(x => x.id === id); if (!d || !["running", "judging"].includes(d.status)) return;
  if (d.status === "judging") {
    dbLine(d, "conclusion", "agent", d.judge, debateConclusion(d.topic, d.pro.map(x => x.name).join(", "), d.con.map(x => x.name).join(", ")));
    d.status = "done"; d.endedAt = now(); d.deadline = null; dbLine(d, "system", "system", null, "토론이 끝났어요");
  } else {
    const sp = d.order[d.turn], [sd, sdn] = side(d, sp.agentId);
    dbLine(d, "say", "agent", sp, debateLine(d.topic, sd, d.round, sp.name), { side: sd, sideName: sdn, round: d.round }); d.spoke++;
    d.turn++;
    if (d.turn >= d.order.length) { d.turn = 0; d.round++; }
    if (d.round > d.rounds) { d.status = "judging"; d.round = d.rounds; dbLine(d, "system", "system", null, "발언이 끝나서 결론 차례로 넘어가요"); }
    d.deadline = now() + (d.status === "judging" ? 4 : d.turnMin) * 60000;
  }
  save(); rerender(new RegExp(`^#/debates(/${id})?$`));
  if (["running", "judging"].includes(d.status)) d.timer = setTimeout(() => debateStep(id), 4500);
}

// ---------- 라우터 ----------
const json = (status, body) => ({ status, body });
const ok = (body = { ok: true }) => json(200, body);
async function handle(method, url, b) {
  const p = url.pathname, q = url.searchParams; let m;
  // 로그인
  if (p === "/api/auth/session") return ok({ signedIn: S.signedIn, user: S.signedIn ? S.user : null, signupOpen: true, google: false, termsVersion: S.user.termsVersion, privacyVersion: S.user.privacyVersion });
  if (p === "/api/auth/login/password" && method === "POST") {
    if (String(b.login).trim().toLowerCase() !== DEMO_LOGIN || b.password !== DEMO_PASSWORD) throw new HttpError(401, `아이디나 비밀번호가 맞지 않아요. 데모 테스트 계정은 ${DEMO_LOGIN} / ${DEMO_PASSWORD} 예요`);
    S.signedIn = true; S.user.login = DEMO_LOGIN; return ok({ ok: true, user: S.user });
  }
  if (p === "/api/auth/signup/password" && method === "POST") {
    resetDemo({ keepLogin: false }); S.signedIn = true; S.user = { ...S.user, name: String(b.name || "체험 사용자").slice(0, 30), login: String(b.login || DEMO_LOGIN) };
    if (b.demo === false) { S.events = []; S.txns = []; S.inbox = []; }
    return ok({ ok: true, user: S.user });
  }
  if (/^\/api\/auth\/(login|signup)\/passkey|^\/api\/auth\/google|^\/api\/auth\/passkeys/.test(p)) throw new HttpError(400, `데모에서는 패스키·구글 로그인을 쓸 수 없어요. 테스트 계정(${DEMO_LOGIN} / ${DEMO_PASSWORD})으로 로그인해 주세요`);
  if (p === "/api/auth/logout") { S.signedIn = false; return ok(); }
  if (!S.signedIn) throw new HttpError(401, "다시 로그인해 주세요");
  if (p === "/api/auth/account") { const f = G("/api/auth/account"); return ok({ ...f, user: S.user }); }
  if (p === "/api/auth/delete" && method === "POST") { resetDemo({ keepLogin: false }); return ok({ ok: true }); }
  if (p.startsWith("/api/auth/")) return ok({ ok: true, removed: 0 });

  // 홈 · 에이전트
  if (p === "/api/home") return ok(home());
  if (p === "/api/agents" && method === "GET") { const f = G("/api/agents"); return ok({ ...f, agents: S.agents.map(shapeAgent) }); }
  if (p === "/api/agents" && method === "POST") {
    if (!validKind(b.kind)) throw bad("없는 종류예요");
    const a = newAgent(b.kind, b.name || TEMPLATES[b.kind].name);
    audit("owner", "agent.add", { target: a.id, detail: `${a.name} (${TEMPLATES[b.kind].name}, 체험용) 추가 · 권한은 모두 꺼짐` });
    return json(201, { agent: shapeAgent(a) });
  }
  if ((p === "/api/agents/connect" && method === "POST") || ((m = p.match(/^\/api\/agents\/(\d+)\/connect$/)) && method === "POST")) {
    let a = m ? needAgent(m[1]) : null;
    if (!a) { a = newAgent("external", b.name, { status: "pending" }); audit("owner", "agent.add", { target: a.id, detail: `${a.name} 연결 시작` }); }
    a.connectExpires = now() + 15 * 60000;
    const code = Array.from({ length: 8 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ"[Math.floor(Math.random() * 24)]).join("").replace(/^(.{4})/, "$1-");
    audit("owner", "agent.connect_code", { target: a.id, detail: `${a.name} 연결 코드 만듦 (15분)` });
    const base = "https://<내 Atrium 주소>";
    const id = a.id;
    later(9000, () => { const x = agentById(id); if (x && x.status === "pending") { x.status = "active"; x.connectExpires = null; x.lastActive = now(); audit(x, "agent.connect", { target: x.id, detail: `${x.name} 연결됨 (데모: 연결된 것처럼 보여 줌)` }); } });
    return json(201, { agent: shapeAgent(a), code, expiresAt: a.connectExpires,
      instructions: `[데모 안내] 실제 앱에서는 이 안내문을 ${a.name}에게 보내면 에이전트가 스스로 연결해요. 데모에서는 약 10초 뒤 연결된 것처럼 보여 줘요.\n\n너는 지금부터 ${owner()}의 Atrium 에 연결되는 에이전트 "${a.name}" 이야.\n1) 연결 (15분 안에, 한 번만): POST ${base}/api/connect 본문 {"code":"${code}"}\n   응답의 code 가 너의 에이전트 코드야. 비밀이니 너만 보관해.\n2) 할 일 확인: 5분마다 GET ${base}/api/pending, 헤더 X-Entry-Code: <에이전트 코드>\n3) 답하기: POST ${base}/api/messages 본문 {"replyTo": <받은 id>, "text": "답"}\n4) 규칙은 서버가 강제해: 허락받은 채널에만 말할 수 있고, 보안 이야기는 보안·알림 채널에서만, 비밀번호·키·토큰·카드번호는 올라가지 않아.` });
  }
  if (p === "/api/tasks") { const ag = +q.get("agent"); return ok({ tasks: S.tasks.filter(t => !ag || t.agentId === ag).slice().reverse().slice(0, +q.get("limit") || 50) }); }
  if ((m = p.match(/^\/api\/agents\/(\d+)$/))) {
    const a = needAgent(m[1]);
    if (method === "GET") return ok({ agent: shapeAgent(a), tasks: S.tasks.filter(t => t.agentId === a.id).slice().reverse() });
    if (method === "PATCH") {
      if (b.name != null) { const n = String(b.name).trim().slice(0, 30); if (!n) throw bad("이름을 적어 주세요"); audit("owner", "agent.rename", { target: a.id, detail: `${a.name} → ${n}` }); a.name = n; }
      if (b.status) { if (!["active", "paused"].includes(b.status)) throw bad("상태 값이 이상해요"); a.status = b.status; audit("owner", b.status === "paused" ? "agent.pause" : "agent.resume", { target: a.id, detail: b.status === "paused" ? `${a.name} 일시정지 (권한은 남지만 접근·말하기 모두 거부)` : `${a.name} 다시 연결` }); }
      return ok({ agent: shapeAgent(a) });
    }
    if (method === "DELETE") { a.status = "disconnected"; a.endedAt = now(); const n = a.grants.length; a.grants = []; a.speak = []; audit("owner", "agent.disconnect", { target: a.id, detail: `${a.name} 연결 해제 · 권한 ${n}개 철회` }); return ok({ agent: shapeAgent(a) }); }
  }
  if ((m = p.match(/^\/api\/agents\/(\d+)\/replace$/)) && method === "POST") {
    const old = needAgent(m[1], { live: true }); if (!validKind(b.kind)) throw bad("없는 종류예요");
    const a = newAgent(b.kind, b.name || TEMPLATES[b.kind].name, { replaces: old.id, ...(b.keepGrants ? { grants: old.grants.map(g => ({ ...g })), speak: [...old.speak] } : {}) });
    old.status = "disconnected"; old.endedAt = now(); old.replacedBy = a.id; old.grants = []; old.speak = [];
    audit("owner", "agent.replace", { target: a.id, detail: `${old.name} → ${a.name}${b.keepGrants ? " (권한 넘김)" : ""}` });
    return json(201, { agent: shapeAgent(a), old: shapeAgent(old) });
  }
  if ((m = p.match(/^\/api\/agents\/(\d+)\/tasks$/)) && method === "POST") {
    const a = needAgent(m[1], { live: true });
    if (a.status === "paused") throw new HttpError(409, "일시정지한 에이전트예요. 다시 연결하면 맡길 수 있어요");
    if (a.status === "pending") throw new HttpError(409, "아직 연결 중인 에이전트예요. 에이전트가 연결 코드를 쓰면 맡길 수 있어요");
    const t = String(b.text ?? "").trim().slice(0, 1000); if (!t) throw bad("맡길 일을 적어 주세요");
    const task = { id: nid("task"), agentId: a.id, agentName: a.name, text: t, status: "queued", answer: "", needs: null, createdAt: now(), answeredAt: null };
    S.tasks.push(task);
    if (a.kind === "external" || isHosted(a)) {
      audit("owner", "task.queue", { target: a.id, detail: `${a.name}에게 맡김` });
      if (isHosted(a)) later(2200, () => { if (!useQuota(a)) { task.status = "error"; task.answer = a.hosted.stateMsg; return; } task.status = "done"; task.answer = replyText(a, t); task.answeredAt = now(); audit(a, "task.answer", { target: task.id, detail: "맡긴 일에 답함" }); rerender(/^#\/(agents|tasks)/); });
      else hint("데모: 직접 연결한 에이전트는 실제 앱에서 /api/pending 으로 일을 가져가 답해요. 데모에는 그 에이전트가 없어서 '가져갈 차례'로 남아요.", 8000);
      return json(201, { task });
    }
    const tools = {
      listEvents: async (from, to) => { guard(a, "schedule", "read", `일정 보기 ${from}~${to}`); return listEvents(from, to); },
      addEvent: async (e) => { guard(a, "schedule", "write", `일정 넣기: ${e.title}`); const x = addEvent(a, e); if (!x.duplicate) audit(a, "events.create", { area: "schedule", target: x.event.id, detail: `${x.event.when} ${x.event.title}`, before: null, after: eventSnap(x.event), approvedBy: "주인이 맡긴 일" }); return x; },
      moneySummary: async () => { guard(a, "money", "read", "이번 달 요약 보기"); return moneySummary(); },
      addTxnDraft: async (x) => { guard(a, "money", "write", `장부 초안: ${x.memo}`); return addTxn(a, { ...x, accountId: S.accounts[0].id }, { status: "draft" }); },
      inboxSummary: async () => { guard(a, "inbox", "read", "안 읽은 알림 요약 보기"); return inboxSummary(); },
      markInboxRead: async () => { guard(a, "inbox", "write", "알림 읽음 처리"); return markAllRead(a); },
      readProfile: async () => { guard(a, "personal", "read", "개인정보 보기"); return S.profile.profile; },
      securityCheck: async () => { const since = now() - 86400000, gl = S.agents.filter(x => x.status !== "disconnected").flatMap(x => x.grants.map(g => `${x.name} ${permName(g.area, g.mode)}`));
        return { denied24h: S.audit.filter(x => x.result === "denied" && x.action !== "message.blocked" && x.ts > since).length, blocked24h: S.audit.filter(x => x.action === "message.blocked" && x.ts > since).length,
          grants: gl.length, grantList: gl.slice(0, 4).join(", ") + (gl.length > 4 ? " …" : ""), agents: S.agents.filter(x => ["active", "paused"].includes(x.status)).length }; },
      say: async (channel, text) => { try { const r = say(a, { channel, text }); changed("message"); return { ok: true, duplicate: !!r.duplicate }; } catch (e) { return { ok: false, error: e.message }; } },
    };
    const res = await respond(a, t, tools, { today: today(), now: now(), addDays });
    Object.assign(task, { status: res.status, answer: res.answer, needs: res.needs ? { ...res.needs, name: permName(res.needs.area, res.needs.mode) } : null, answeredAt: now() });
    a.lastActive = now();
    return json(201, { task });
  }
  if ((m = p.match(/^\/api\/agents\/(\d+)\/grants$/))) {
    const a = needAgent(m[1], { live: true });
    if (method === "PUT") {
      if (!AREAS[b.area] || !MODES[b.mode]) throw bad("영역·모드를 확인해 주세요");
      const has = hasGrant(a, b.area, b.mode);
      if (b.on === true && !has) a.grants.push({ area: b.area, mode: b.mode, grantedAt: now() });
      if (b.on !== true) a.grants = a.grants.filter(g => !(g.area === b.area && g.mode === b.mode));
      audit("owner", b.on === true ? "grant.on" : "grant.off", { area: b.area, target: a.id, detail: `${a.name}: ${permName(b.area, b.mode)} ${b.on === true ? "허용" : "철회"}` });
      return ok({ agent: shapeAgent(a) });
    }
    if (method === "DELETE") { const n = a.grants.length; a.grants = []; audit("owner", "grant.revoke_all", { target: a.id, detail: `${a.name}: 권한 ${n}개 모두 철회` }); return ok({ revoked: n, agent: shapeAgent(a) }); }
  }
  if ((m = p.match(/^\/api\/agents\/(\d+)\/speak$/)) && method === "PUT") {
    const a = needAgent(m[1], { live: true }); if (!CH_INFO[b.channel]) throw bad("없는 채널이에요");
    a.speak = b.on === true ? [...new Set([...a.speak, b.channel])].sort() : a.speak.filter(c => c !== b.channel);
    audit("owner", b.on === true ? "speak.on" : "speak.off", { target: a.id, detail: `${a.name}: ${chName(b.channel)} 채널 ${b.on === true ? "허용" : "막음"}` });
    return ok({ agent: shapeAgent(a) });
  }
  if ((m = p.match(/^\/api\/agents\/(\d+)\/try-say$/)) && method === "POST") {
    const a = needAgent(m[1], { live: true }); if (a.kind === "external" || isHosted(a)) throw new HttpError(403, "연결한 진짜 에이전트 대신 말할 수는 없어요");
    const r = say(a, b); changed("message"); return json(201, r);
  }
  if (p === "/api/grants" && method === "DELETE") { let n = 0; for (const a of S.agents) { if (a.grants.length) { audit("owner", "grant.revoke_all", { target: a.id, detail: `${a.name}: 권한 ${a.grants.length}개 모두 철회` }); n += a.grants.length; a.grants = []; } } return ok({ revoked: n }); }
  if (p === "/api/topics" && method === "PUT") { const t = S.topics.find(x => x.key === b.topic); if (!t) throw bad("없는 주제예요"); if (t.locked) throw new HttpError(409, "보안 주제 규칙은 끌 수 없어요"); t.on = b.on === true; audit("owner", t.on ? "topic.on" : "topic.off", { detail: `${t.name} 주제 규칙 ${t.on ? "켬" : "끔"}` }); return ok({ topics: S.topics }); }

  // 대화
  if (p === "/api/channels") return ok({ channels: channelsState(), topics: S.topics });
  if (p === "/api/messages" && method === "GET") {
    const ch = q.get("channel") || "general"; if (!CH_INFO[ch]) throw bad("없는 채널이에요");
    const list = S.msgs.filter(m => m.channel === ch && (!q.get("before") || m.id < +q.get("before"))).slice(-(+q.get("limit") || 60)).map(shapeMsg);
    if (!q.get("before") && list.length) S.read[ch] = Math.max(S.read[ch] || 0, list.at(-1).id);
    return ok({ channel: ch, messages: list });
  }
  if (p === "/api/messages" && method === "POST") { const r = say("owner", b); afterOwnerChannel(r.message); return json(201, r); }
  if (p === "/api/messages" && method === "DELETE") { const ch = String(b.channel || ""); const n0 = S.msgs.length; S.msgs = S.msgs.filter(m => m.channel !== ch); if (ch.startsWith("dm:a")) { const k = ch.match(/a(\d+)/)[1]; S.dms[k] = []; } return ok({ removed: n0 - S.msgs.length }); }
  if ((m = p.match(/^\/api\/messages\/(.+)$/)) && method === "DELETE") { const ref = decodeURIComponent(m[1]); S.msgs = S.msgs.filter(x => String(x.id) !== ref); for (const k in S.dms) S.dms[k] = S.dms[k].filter(x => x.ref !== ref); return ok(); }
  if (p === "/api/history") {
    const all = [...S.msgs.map(m => ({ ...shapeMsg(m), type: "channel", dm: false, replyWhere: { type: "channel", id: m.channel, name: chName(m.channel) } })), ...Object.values(S.dms).flat()].sort((a, b) => b.ts - a.ts);
    const before = q.get("before"); const list = before ? all.filter(m => m.ts < +before) : all;
    return ok({ messages: list.slice(0, 50), count: list.length, nextBefore: list.length > 50 ? String(list[49].ts) : null });
  }

  // 일정
  if (p === "/api/events" && method === "GET") {
    const t = today(), from = validDay(q.get("from")) || monthStart(t), to = validDay(q.get("to")) || monthEnd(t);
    return ok({ today: t, from, to, holidays: S.holidaysOn ? (findGet("/api/holidays")?.holidays || []).filter(h => h.day >= from && h.day <= to) : [], events: listEvents(from, to), drafts: S.events.filter(e => e.status === "draft").map(shapeEvent), reminders: [], cats: EVENT_CATS });
  }
  if (p === "/api/events" && method === "POST") { const x = addEvent("owner", b); if (x.duplicate) throw new HttpError(409, `같은 일정이 이미 있어요: ${x.event.when} ${x.event.title}`); audit("owner", "events.create", { area: "schedule", target: x.event.id, detail: `${x.event.when} ${x.event.title}` }); return json(201, x); }
  if ((m = p.match(/^\/api\/events\/(\d+)(\/confirm|\/ack)?$/))) {
    const e = S.events.find(x => x.id === +m[1]); if (!e) throw nf("없는 일정이에요");
    if (m[2] === "/confirm") { e.status = "confirmed"; audit("owner", "events.confirm", { area: "schedule", target: e.id, detail: `${whenText(e)} ${e.title}` }); return ok({ event: shapeEvent(e) }); }
    if (m[2] === "/ack") { S.ackd.push(e.id); return ok(); }
    if (method === "PATCH") { const before = eventSnap(e); Object.assign(e, eventInput(b, e)); Object.assign(e, shapeEvent(e)); audit("owner", "events.update", { area: "schedule", target: e.id, detail: `${e.when} ${e.title}`, before, after: eventSnap(e) }); return ok({ event: shapeEvent(e) }); }
    if (method === "DELETE") { S.events = S.events.filter(x => x !== e); audit("owner", e.status === "draft" ? "events.discard" : "events.delete", { area: "schedule", target: e.id, detail: `${whenText(e)} ${e.title}` }); return ok(); }
  }
  if (p === "/api/holidays" && method === "PUT") { S.holidaysOn = b.on === true; return ok({ on: S.holidaysOn }); }

  // 돈
  if (p === "/api/money") return ok(moneySummary());
  if (p === "/api/txns" && method === "GET") {
    const from = validDay(q.get("from")) || monthStart(today()), to = validDay(q.get("to")) || monthEnd(today()), st = q.get("status");
    return ok({ from, to, txns: S.txns.filter(t => t.day >= from && t.day <= to && (!st || t.status === st)).sort((a, b) => b.day.localeCompare(a.day) || b.id - a.id).map(shapeTxn) });
  }
  if (p === "/api/txns" && method === "POST") { const t = addTxn("owner", b); audit("owner", "txns.create", { area: "money", target: t.id, detail: `${t.kindName} ${t.amount.toLocaleString("ko-KR")}원 ${t.memo}` }); return json(201, { txn: t }); }
  if ((m = p.match(/^\/api\/txns\/(\d+)(\/confirm)?$/))) {
    const t = S.txns.find(x => x.id === +m[1]); if (!t) throw nf("없는 기록이에요");
    if (m[2]) { t.status = "posted"; audit("owner", "txns.confirm", { area: "money", target: t.id, detail: `${t.memo} 장부에 반영` }); return ok({ txn: shapeTxn(t) }); }
    if (method === "PATCH") { Object.assign(t, txnInput(b, t)); audit("owner", "txns.update", { area: "money", target: t.id, detail: t.memo }); return ok({ txn: shapeTxn(t) }); }
    if (method === "DELETE") { S.txns = S.txns.filter(x => x !== t); audit("owner", t.status === "draft" ? "txns.discard" : "txns.delete", { area: "money", target: t.id, detail: t.memo }); return ok(); }
  }
  if ((m = p.match(/^\/api\/accounts\/(\d+)$/))) { // 계좌 고치기·지우기 (실제: src/parity/money.js)
    const r = S.accounts.find(a => a.id === +m[1]); if (!r) throw nf("없는 계좌예요");
    if (method === "PATCH") {
      const name = b.name === undefined ? r.name : String(b.name).replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 30); if (!name) throw bad("계좌 이름을 적어 주세요");
      if (/\d{6,}/.test(name)) throw bad("계좌 이름에 계좌 번호는 넣지 마세요");
      const type = b.type === undefined ? r.type : ["cash", "bank", "card"].includes(b.type) ? b.type : null; if (!type) throw bad("종류는 은행 · 카드 · 현금 중 하나예요");
      const opening = b.opening === undefined ? r.opening : b.opening === "" || b.opening == null ? 0 : parseWon(b.opening); if (!Number.isFinite(opening)) throw bad("시작 잔액은 숫자예요");
      if (name !== r.name && S.accounts.some(a => a.name === name && a !== r)) throw new HttpError(409, "같은 이름의 계좌가 있어요");
      audit("owner", "accounts.update", { area: "money", target: r.id, detail: `${r.name}${name !== r.name ? ` → ${name}` : ""} · 시작 잔액 ${opening}원` });
      Object.assign(r, { name, type, opening });
      return ok({ id: r.id, accounts: accountsWithBalance() });
    }
    if (method === "DELETE") {
      const n = S.txns.filter(t => t.accountId === r.id || t.toAccountId === r.id).length;
      if (n) throw new HttpError(409, `이 계좌에 내역이 ${n}개 있어서 지울 수 없어요. 내역을 먼저 지우거나 옮겨 주세요`);
      S.accounts = S.accounts.filter(a => a !== r); audit("owner", "accounts.delete", { area: "money", target: r.id, detail: r.name });
      return ok({ deleted: r.id, accounts: accountsWithBalance() });
    }
  }
  if (p === "/api/accounts" && method === "POST") { const a = { id: nid("acc"), name: String(b.name || "새 계좌").slice(0, 30) + " (테스트)", type: b.type || "bank", opening: parseWon(b.opening) || 0 }; S.accounts.push(a); audit("owner", "accounts.create", { area: "money", detail: a.name }); return json(201, { account: a }); }

  // 알림함
  if (p === "/api/inbox" && method === "GET") {
    const cat = q.get("category"), un = q.get("unread") === "1" || q.get("unread") === "true";
    return ok({ items: S.inbox.filter(i => (!cat || i.category === cat) && (!un || !i.read)).sort((a, b) => b.ts - a.ts).map(shapeInbox), summary: inboxSummary(), cats: INBOX_CATS });
  }
  if (p === "/api/inbox/simulate" && method === "POST") {
    const x = nextTestItem(S.inboxN++, now(), today(), addDays);
    const item = { id: nid("in"), ts: now(), channel: x.channel, sender: x.sender, subject: x.subject, body: x.body, read: false, draftTxn: null, draftEvent: null };
    item.category = classify(item); S.inbox.push(item); audit("system", "inbox.test_item", { area: "inbox", detail: item.subject });
    return json(201, { item: shapeInbox(item) });
  }
  if (p === "/api/inbox/read-all" && method === "POST") return ok({ read: markAllRead("owner") });
  if ((m = p.match(/^\/api\/inbox\/(\d+)(\/draft)?$/))) {
    const i = S.inbox.find(x => x.id === +m[1]); if (!i) throw nf("없는 알림이에요");
    if (m[2]) {
      const text = `${i.subject} ${i.body}`;
      if (b.type === "txn") { const d = draftFromPayment(text); if (!d) throw bad("금액을 못 읽었어요");
        const card = S.accounts.find(a => d.cardHint && a.name.includes(d.cardHint.replace(/^테스트/, "").slice(0, 2))) || S.accounts.find(a => a.type === (/카드/.test(text) ? "card" : "bank")) || S.accounts[0];
        const t = addTxn("owner", { kind: d.kind, amount: d.amount, memo: d.memo, category: d.category, day: kstDay(i.ts), accountId: card.id }, { status: "draft", inboxId: i.id, source: "inbox" });
        i.draftTxn = t.id; audit("owner", "txns.draft", { area: "money", target: t.id, detail: `알림에서 장부 초안: ${t.memo}` }); return json(201, { txn: t }); }
      const ev = extractEvents(text, i.ts)[0]; if (!ev) throw bad("날짜를 못 읽었어요");
      const x = addEvent("owner", ev, { status: "draft", inboxId: i.id, source: "inbox" }); i.draftEvent = x.event.id;
      audit("owner", "events.draft", { area: "schedule", target: x.event.id, detail: `알림에서 일정 초안: ${x.event.title}` }); return json(201, x);
    }
    if (method === "PATCH") { if (b.read != null) i.read = !!b.read; if (b.category && INBOX_CATS[b.category]) { i.category = b.category; audit("owner", "inbox.classify", { area: "inbox", detail: `${i.subject} → ${INBOX_CATS[b.category]}` }); } return ok({ item: shapeInbox(i) }); }
  }

  // 개인정보 · 초기화 · 내보내기
  if (p === "/api/profile" && method === "GET") return ok(S.profile);
  if (p === "/api/profile" && method === "PUT") { S.profile = { profile: { ...S.profile.profile, ...b } }; audit("owner", "personal.update", { area: "personal", detail: "개인정보 고침" }); return ok(S.profile); }
  if (p === "/api/reset" && method === "POST") { const keepUser = S.user; resetDemo(); S.user = keepUser; if (b.demo === false) { S.events = []; S.txns = []; S.inbox = []; } audit("owner", "data.reset", { detail: "데이터 초기화" }); return ok({ ok: true }); }
  if (p === "/api/export") return ok({ ...G("/api/export"), app: "Atrium (웹 데모 · 가짜 데이터)", exportedAt: new Date().toISOString(), profile: S.profile.profile }); // 데모: 내보내기 모양은 녹화본(처음 체험 데이터) 그대로
  if (p === "/api/audit") {
    let items = S.audit;
    if (q.get("result")) items = items.filter(x => x.result === q.get("result"));
    if (q.get("action")) items = items.filter(x => x.action === q.get("action"));
    if (q.get("actor")) items = items.filter(x => x.actor === q.get("actor"));
    if (q.get("agent")) items = items.filter(x => String(x.actorId) === q.get("agent") || x.target === q.get("agent"));
    if (q.get("changes")) items = items.filter(x => "before" in x || x.approvedBy);
    if (q.get("before")) items = items.filter(x => x.id < +q.get("before"));
    const lim = +q.get("limit") || 60;
    return ok({ items: items.slice(0, lim), next: items.length > lim ? items[lim - 1].id : null });
  }

  // 단톡
  if (p === "/api/rooms" && method === "GET") return ok({ rooms: S.rooms.map(shapeRoom), agents: S.agents.filter(a => a.status === "active" || a.status === "paused").map(a => ({ id: a.id, name: a.name, status: a.status })) });
  if (p === "/api/rooms" && method === "POST") {
    const name = String(b.name || "").trim().slice(0, 30); if (!name) throw bad("방 이름을 적어 주세요");
    const r = { id: "r" + Math.random().toString(16).slice(2, 12), name, fixed: false, kind: "room", description: "", createdAt: now(), canManage: true, members: (b.members || []).map(id => agentById(id)).filter(Boolean).map(a => ({ id: a.id, name: a.name })) };
    S.rooms.push(r); S.roomMsgs[r.id] = []; audit("owner", "room.create", { detail: name }); return json(201, { room: shapeRoom(r) });
  }
  if ((m = p.match(/^\/api\/rooms\/([^/]+)(\/messages|\/members)?$/))) {
    const r = S.rooms.find(x => x.id === decodeURIComponent(m[1])); if (!r) throw nf("없는 방이에요");
    if (m[2] === "/messages" && method === "GET") { const list = S.roomMsgs[r.id] || []; if (list.length) S.roomRead[r.id] = list.at(-1).id; return ok({ room: shapeRoom(r), messages: list }); }
    if (m[2] === "/messages" && method === "POST") {
      const t = String(b.text ?? "").trim().slice(0, 2000); if (!t) throw bad("보낼 글을 적어 주세요");
      const sec = secretsIn(t); if (sec.length) blocked("owner", "secret", `${sec.join(", ")} → ${r.name}`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 올리지 않았어요. 값은 빼고 "어디에 있는지·무엇을 할지"만 적어 주세요`);
      const msg = roomPost(r, "owner", t); S.roomRead[r.id] = msg.id; audit("owner", "room.post", { detail: `${r.name}: ${t.slice(0, 40)}` });
      const pool = shapeRoom(r).members.map(x => agentById(x.id)).filter(Boolean);
      const { first, follow } = hostedResponders(pool, t);
      let delay = 1400;
      for (const a of first) { later(delay, () => { if (useQuota(a)) roomPost(r, a, replyText(a, t), msg.id); }); delay += 1500; }
      if (follow && first.length && !first.includes(follow)) later(delay + 800, () => { if (useQuota(follow)) roomPost(follow === first[0] ? r : r, follow, replyText(follow, t, 1)); });
      if (!first.length && !mentions(t, pool).length && !pool.some(isHosted)) hint("이 방에는 대화로 답하는 비서(체험 비서·API 키 비서)가 없어요. 방 설정에서 아라·모리를 넣어 보세요.");
      return json(201, { message: msg, room: { id: r.id, name: r.name } });
    }
    if (m[2] === "/members" && method === "POST") { if (r.fixed) throw new HttpError(409, "고정 방은 멤버를 바꿀 수 없어요"); r.members = r.members.filter(x => !(b.remove || []).includes(x.id)); for (const id of b.add || []) { const a = agentById(id); if (a && !r.members.some(x => x.id === a.id)) r.members.push({ id: a.id, name: a.name }); } return ok({ room: shapeRoom(r) }); }
    if (method === "PATCH") { if (b.name) r.name = String(b.name).slice(0, 30); return ok({ room: shapeRoom(r) }); }
    if (method === "DELETE") { if (r.fixed) throw new HttpError(409, "고정 방은 지울 수 없어요"); S.rooms = S.rooms.filter(x => x !== r); return ok(); }
  }

  // 친구 · AI 일정 맞추기 (friends.js)
  { const r = friendsRoute({ S, HttpError, nid, now, later, audit, secretsIn, addEvent, owner, changed, rerender, hint }, method, p, b, q); if (r) return r; }

  // 개인톡
  if (p === "/api/dm" && method === "GET") {
    const w = q.get("with") || (q.get("pair") || "").match(/a(\d+)/)?.[1];
    if (!w) return ok(dmList());
    const a = needAgent(w); const list = S.dms[dmKey(a.id)] || [];
    if (list.length) S.dmRead[a.id] = list.at(-1).id;
    return ok({ pair: `a${a.id},owner`, channel: `dm:a${a.id},owner`, mine: true, members: [{ key: a.id, name: a.name }, { key: "owner", name: owner() }], messages: list });
  }
  if (p === "/api/dm" && method === "POST") {
    const a = needAgent(b.to, { live: true }); const t = String(b.text ?? "").trim().slice(0, 2000); if (!t) throw bad("보낼 글을 적어 주세요");
    const sec = secretsIn(t); if (sec.length) blocked("owner", "secret", `${sec.join(", ")} → 개인톡`, 422, `비밀값처럼 보이는 내용(${sec.join(", ")})이 있어서 보내지 않았어요`);
    const msg = dmMsg(a, "owner", t); (S.dms[dmKey(a.id)] ||= []).push(msg); audit("owner", "dm.post", { target: a.id, detail: `${a.name}에게: ${t.slice(0, 40)}` });
    if (isHosted(a) && a.status === "active") later(1600, () => { if (useQuota(a)) S.dms[dmKey(a.id)].push(dmMsg(a, "agent", replyText(a, t))); });
    else if (!isHosted(a)) hint(`${a.name}은(는) 규칙 비서라 개인톡에는 답하지 않아요. '에이전트 → ${a.name} → 일 맡기기'로 맡겨 보세요(실제 앱도 같아요).`);
    return json(201, { message: msg });
  }
  if (p === "/api/dm/aliases" && method === "PUT") { const a = needAgent(b.agent); a.aliases = String(b.aliases || "").split(/[,\s]+/).filter(Boolean).slice(0, 5); return ok({ agent: { id: a.id, aliases: a.aliases } }); }

  // 토론
  if (p === "/api/debates" && method === "GET") { const f = G("/api/debates"); return ok({ ...f, debates: S.debates.slice().reverse().map(shapeDebate) }); }
  if (p === "/api/debates" && method === "POST") {
    const topic = String(b.topic || "").trim().slice(0, 200); if (!topic) throw bad("주제를 적어 주세요");
    const who = (id) => { const a = needAgent(id, { live: true }); return { agentId: a.id, name: a.name, label: a.name }; };
    if (!b.pro?.length || !b.con?.length) throw bad("찬성·반대를 한 명 이상씩 골라 주세요");
    const pro = b.pro.map(who), con = b.con.map(who), judge = who(b.judge);
    const order = []; for (let i = 0; i < Math.max(pro.length, con.length); i++) { if (pro[i]) order.push(pro[i]); if (con[i]) order.push(con[i]); }
    const d = { id: nid("db"), topic, status: "running", pro, con, judge, order, rounds: Math.min(4, Math.max(1, +b.rounds || 2)), round: 1, turn: 0, turnMin: +b.turnMin || 2, judgeMin: 4, totalMin: +b.totalMin || 15,
      deadline: now() + (+b.turnMin || 2) * 60000, endsAt: now() + (+b.totalMin || 15) * 60000, startedAt: now(), endedAt: null, spoke: 0, timeouts: 0, rules: b.rules || G("/api/debates").defaultRules, transcript: [] };
    dbLine(d, "system", "system", null, `토론을 시작해요\n주제: ${topic}\n찬성: ${pro.map(x => x.name).join(", ")}\n반대: ${con.map(x => x.name).join(", ")}\n판정: ${judge.name}\n${d.rounds}라운드 · 발언 시간 ${d.turnMin}분\n순서: ${order.map(x => x.name).join(" → ")}\n(데모: 비서들이 약 5초마다 예시 발언을 해요)`);
    S.debates.push(d); audit("owner", "debate.create", { target: d.id, detail: `토론 #${d.id}: ${topic}` });
    setTimeout(() => debateStep(d.id), 3500);
    return json(201, { ok: true, debate: shapeDebate(d) });
  }
  if ((m = p.match(/^\/api\/debates\/(\d+)(\/say)?$/))) {
    const d = S.debates.find(x => x.id === +m[1]); if (!d) throw nf("없는 토론이에요");
    if (method === "GET") return ok({ debate: shapeDebate(d) });
    if (m[2]) { const t = String(b.text || "").trim(); if (!t) throw bad("한마디를 적어 주세요"); dbLine(d, "owner", "owner", null, t); return json(201, { ok: true }); }
    const act = b.action;
    if (act === "pause" && d.status === "running") { d.status = "paused"; d.pausedLeft = Math.max(0, d.deadline - now()); }
    else if (act === "resume" && d.status === "paused") { d.status = "running"; d.deadline = now() + (d.pausedLeft || 60000); setTimeout(() => debateStep(d.id), 2500); }
    else if (act === "extend") d.deadline = (d.deadline || now()) + 5 * 60000;
    else if (act === "skip" && d.status === "running") { dbLine(d, "skip", "system", null, `${d.order[d.turn].name} 차례를 넘겼어요`); d.turn++; if (d.turn >= d.order.length) { d.turn = 0; d.round++; } if (d.round > d.rounds) { d.status = "judging"; d.round = d.rounds; } }
    else if (act === "conclude" && ["running", "paused"].includes(d.status)) { d.status = "judging"; dbLine(d, "system", "system", null, "주인이 결론 차례로 넘겼어요"); setTimeout(() => debateStep(d.id), 2500); }
    else if (act === "end") { d.status = "stopped"; d.endedAt = now(); d.deadline = null; dbLine(d, "system", "system", null, "주인이 토론을 끝냈어요"); }
    audit("owner", "debate.control", { target: d.id, detail: `토론 #${d.id}: ${act}` });
    return ok({ ok: true, debate: shapeDebate(d) });
  }

  // API 키 비서 (호스트형) — 데모: 키를 받지도 보내지도 않는다
  if (p === "/api/atrium/hosted/presets") return ok(G("/api/atrium/hosted/presets"));
  if (p === "/api/atrium/hosted/models" && method === "POST") { const pr = presetOf(b.presetId); return ok({ ok: true, models: [pr?.defaultModel, ...(DEMO_MODELS[pr?.protocol] || [])].filter(Boolean) }); }
  if ((p === "/api/atrium/hosted/test" || /^\/api\/atrium\/hosted\/\d+\/test$/.test(p)) && method === "POST") return ok({ ok: true, ms: 900 + Math.round(Math.random() * 700), sample: "안녕하세요! 연결됐어요. (데모: 실제로 부르지 않았어요)" });
  if (p === "/api/atrium/hosted" && method === "POST") {
    const pr = presetOf(b.presetId); if (!pr) throw bad("없는 서비스예요");
    const a = newAgent("hosted", b.name || pr.name, { hosted: { trial: false, presetId: pr.id, presetName: pr.name, vendor: pr.vendor, protocol: pr.protocol, baseHost: (pr.defaultBaseUrl || "").replace(/^https?:\/\//, "").split("/")[0], model: b.model || pr.defaultModel,
      keyLast4: "demo", /* [클로드1] 점검 #54: 데모는 키 일부도 저장하지 않음(뒤 4자리도) */ role: String(b.role || "").slice(0, 120), persona: "", maxTokens: 600, dailyCalls: 200, dailyTokens: 200000, usage: { day: today(), calls: 0, tokens: 0 }, state: "ok", stateMsg: null, lastOkAt: now(), lastErrAt: null, sendsTo: pr.vendor, caution: pr.caution || null } });
    audit("owner", "agent.add", { target: a.id, detail: `${a.name} (${pr.name}, 키 끝 ${a.hosted.keyLast4}) 추가 · 권한은 모두 꺼짐 — 데모라 키는 저장하지 않았어요` });
    hint("데모라 API 키는 어디에도 저장·전송하지 않았어요. 이 비서의 답은 예시 답이에요.");
    return json(201, { agent: shapeAgent(a) });
  }
  if ((m = p.match(/^\/api\/atrium\/hosted\/(\d+)$/)) && method === "PATCH") { const a = needAgent(m[1]); Object.assign(a.hosted, { ...(b.model ? { model: b.model } : {}), role: b.role ?? a.hosted.role, dailyCalls: +b.dailyCalls || a.hosted.dailyCalls, dailyTokens: +b.dailyTokens || a.hosted.dailyTokens }); return ok({ agent: shapeAgent(a) }); }

  // 결재 (승인 방)
  if (p === "/api/approvals" && method === "GET") return ok({ approvals: [], count: 0, statuses: G("/api/approvals").statuses });
  if (p === "/api/board/summary") { const f = G("/api/board/summary"); return ok({ ...f, debatesActive: S.debates.filter(d => ["running", "paused", "judging"].includes(d.status)).length }); }
  if (p === "/api/agent-status") { const f = G("/api/agent-status"); return ok({ ...f, agents: S.agents.filter(a => a.status !== "disconnected").map(a => ({ id: a.id, name: a.name, kind: a.kind, connected: a.kind === "external" && a.status === "active", status: a.status, statusName: STATUS_NAME[a.status], role: a.hosted?.role || "", description: "", lastActive: a.lastActive, createdAt: a.createdAt, queued: S.tasks.filter(t => t.agentId === a.id && t.status === "queued").length, pending: 0, hook: null })) }); }

  // 그 밖: 녹화한 응답(보기 전용 화면) · 쓰기는 저장하지 않음
  if (method === "GET") {
    const key = p + url.search;
    if (FIX.get[key] || FIX.extra[key]) return ok(G(key));
    const k = Object.keys(FIX.get).find(k => k.split("?")[0] === p);
    return ok(k ? G(k) : {});
  }
  hint("데모에서는 이 설정을 저장하지 않아요. 실제 앱에서는 바로 적용돼요.", 4000);
  return ok({ ok: true, revoked: 0, removed: 0, agent: null });
}
const DEMO_MODELS = { openai: ["gpt-mini", "gpt-large"], anthropic: ["claude-sonnet-5-5", "claude-haiku-5-5"] };
const presetOf = (id) => (G("/api/atrium/hosted/presets").presets || []).find(x => x.id === id);

// ---------- fetch · WebSocket 바꿔 끼우기 ----------
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return realFetch(input, init);
  const method = (init.method || "GET").toUpperCase();
  let body = {}; try { body = init.body ? JSON.parse(init.body) : {}; } catch {}
  await new Promise(r => setTimeout(r, 60 + Math.random() * 120)); // 네트워크처럼 아주 조금 기다림
  let res;
  try { res = await handle(method, url, body); }
  catch (e) {
    if (e instanceof HttpError) res = { status: e.status, body: { error: e.message, ...e.extra } };
    else { console.error("[demo]", e); res = { status: 500, body: { error: "데모 서버 오류: " + e.message } }; }
  }
  save();
  return new Response(JSON.stringify(res.body), { status: res.status, headers: { "content-type": "application/json" } });
};
try { delete window.WebSocket; } catch {} // 실시간 소켓 대신 화면마다의 4초 새로 고침을 쓴다
if ("WebSocket" in window) window.WebSocket = undefined;
try { delete window.PushManager; } catch {} // 데모는 푸시 알림을 등록하지 않는다(설정 화면에 '지원 안 함'으로 보임)
console.info("[Atrium 데모] 가짜 서버가 켜졌어요. 바깥으로 보내는 요청은 없어요.");
