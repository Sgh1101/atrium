// 기존 허브 기능 이어받기 — 영역: integrations (이 파일은 이 영역 세션만 고친다)
//  #28 일정 종류 고치기(제목 규칙 · 일정 하나) · #30 한국 공휴일(공개 iCal, 하루 한 번) · #29 구글 캘린더(비공개 iCal 주소 또는 서비스 계정, 읽기만)
//  #32 노션 가계부(내부 통합 토큰, 읽어서 가져오기만) · #45 연결 화면이 부르는 상태 API
// 원칙
//  · 바깥 요청은 고정된 https 호스트만(아래 HOSTS). 주소 검사는 src/webhook.js 의 validHookUrl 도 같이 통과해야 한다. 리다이렉트는 같은 호스트 목록 안에서만 1번.
//  · 시험(HOOK_ALLOW_LOCAL=1)일 때만 HOLIDAY_ICS · NOTION_API_BASE · GCAL_API_BASE · GCAL_TOKEN_URL 을 127.0.0.1/localhost 로 바꿀 수 있다.
//  · 비밀값(iCal 비공개 주소 · 서비스 계정 키 · 노션 토큰)은 ATRIUM_KEY_SECRET 으로 AES-GCM 암호화해 intg_conns 에 저장. 응답에는 끝 4자리·이메일 같은 힌트만.
//  · 기본은 읽기만: 구글은 읽기 범위(calendar.events.readonly), 노션은 조회(POST /search, GET /databases, POST /databases/:id/query)만.
//  · 구글 "쓰기"(phase1 에서 옮겨 옴): 서비스 계정 연결 때 주인이 write 를 켠 경우에만 calendar.events 범위로 바꿔, 주인이 넣고·고치고·확정하고·지운
//    Atrium 일정(구글에서 가져온 것 빼고)을 구글에도 똑같이 한다. 짝은 intg_gmap(event_id ↔ 구글 id). 짝지은 일정은 구글에서 고치면 Atrium 도 따라가고(구글이 기준),
//    구글에서 지우면 가져온 기간 안의 것만 Atrium 에서도 지운다. 실패는 연결 상태(pushError)에만 남고 일정 저장은 막지 않는다.
//  · 노션 "쓰기"(phase1 에서 옮겨 옴): 연결 때 write 를 켠 경우에만, 주인이 확정한 장부 줄(직접 적기·초안 확인)을 노션 가계부에 "추가"만 한다(POST /pages).
//    추가한 줄은 노션이 원본(source='notion')이 되어 다음 가져오기부터 노션 내용을 따른다. 고치기·지우기는 노션에 보내지 않는다.
//  · 노션 계좌 잔액(읽기): 같은 통합에 이름에 "잔액"이 들어간 데이터베이스가 있으면 가져올 때 같이 읽어 intg_nbal 에 통째로 바꿔 둔다.
import { kstDay, kstTime, addDays, dayMs, ymd, validDay, validTime, monthStart, monthEnd, sameEvent, guessEventCat, EVENT_CATS, whenText } from "../lib/time.js";
import { txnKind, guessCat } from "../lib/money.js";
import { b64u } from "../lib/crypto.js";
import { encryptSecret, decryptSecret, last4 } from "../phase1/crypto.js";
import { validHookUrl } from "../webhook.js";

const HOLIDAY_ICS = "https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics";
const NOTION_API = "https://api.notion.com/v1", NOTION_VERSION = "2022-06-28";
const GCAL_API = "https://www.googleapis.com/calendar/v3", GCAL_TOKEN = "https://oauth2.googleapis.com/token";
const GCAL_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly", GCAL_SCOPE_RW = "https://www.googleapis.com/auth/calendar.events";
const HOSTS = { holiday: ["calendar.google.com"], ics: ["calendar.google.com"], notion: ["api.notion.com"], gapi: ["www.googleapis.com"], gtoken: ["oauth2.googleapis.com"] };
const DAY_MS = 86400000, HOLIDAY_EVERY = DAY_MS, HOLIDAY_RETRY = 3600000, GCAL_EVERY = 15 * 60000;
const PAST_DAYS = 30, FUTURE_DAYS = 400, MAX_EVENTS = 3000, FETCH_MS = 12000, MAX_BYTES = 6_000_000;
const OWNER = { type: "owner", id: null, name: "나" };

const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const catKey = (title) => String(title || "").normalize("NFKC").toLowerCase().replace(/\s+/g, "").slice(0, 120);
const validCat = (c) => { const v = String(c ?? "").trim(); if (v === "" || v.toLowerCase() === "auto" || v === "자동") return "auto"; if (EVENT_CATS[v.toLowerCase()]) return v.toLowerCase(); return Object.keys(EVENT_CATS).find(k => EVENT_CATS[k] === v) || null; };
const jparse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const isLocal = (u) => { try { const h = new URL(u).hostname; return h === "127.0.0.1" || h === "localhost"; } catch { return false; } };

// ---------- 표 ----------
export function migrate(app) {
  const q = (s) => app.sql.exec(s);
  q("CREATE TABLE IF NOT EXISTS intg_event_cats(tkey TEXT PRIMARY KEY, title TEXT NOT NULL, cat TEXT NOT NULL, who TEXT NOT NULL, at INTEGER NOT NULL)");
  q("CREATE TABLE IF NOT EXISTS intg_holidays(day TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(day, name))");
  q("CREATE TABLE IF NOT EXISTS intg_conns(kind TEXT PRIMARY KEY, box TEXT NOT NULL, info TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)");
  // 바깥 항목(구글 일정 uid · 노션 페이지 id) ↔ Atrium 줄(events.id · txns.id). 같은 것을 두 번 넣지 않게
  q("CREATE TABLE IF NOT EXISTS intg_ext(src TEXT NOT NULL, uid TEXT NOT NULL, ref_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(src, uid))");
  q("CREATE TABLE IF NOT EXISTS intg_nbal(page_id TEXT PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL, at INTEGER, synced_at INTEGER NOT NULL)"); // 노션 계좌 잔액(읽기)
  q("CREATE TABLE IF NOT EXISTS intg_gmap(event_id INTEGER PRIMARY KEY, gid TEXT NOT NULL UNIQUE, at INTEGER NOT NULL)"); // Atrium 일정 ↔ 구글에 넣은 일정(쓰기 켠 경우)
}

// ---------- 바깥 요청 ----------
function outboundOk(url, env, hosts) {
  let u; try { u = new URL(String(url)); } catch { return false; }
  if (env.HOOK_ALLOW_LOCAL === "1" && isLocal(u.toString()) && (u.protocol === "http:" || u.protocol === "https:")) return true;
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  return hosts.includes(u.hostname.toLowerCase()) && validHookUrl(u.toString(), {});
}
/** 시험용 바꾸기 값은 HOOK_ALLOW_LOCAL=1 이고 로컬 주소일 때만 받는다 */
const testBase = (env, name, def) => env.HOOK_ALLOW_LOCAL === "1" && env[name] && isLocal(env[name]) ? String(env[name]).replace(/\/+$/, "") : def;

async function fetchOut(app, url, init, hosts) {
  let cur = String(url);
  for (let hop = 0; hop < 2; hop++) {
    if (!outboundOk(cur, app.env, hosts)) throw new Error("허용되지 않은 주소예요");
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), FETCH_MS);
    let res;
    try { res = await fetch(cur, { ...init, signal: ac.signal, redirect: "manual" }); }
    catch (e) { throw new Error(e && e.name === "AbortError" ? "시간이 너무 오래 걸려요" : "연결하지 못했어요"); }
    finally { clearTimeout(t); }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location") && hop === 0) { cur = new URL(res.headers.get("location"), cur).toString(); continue; }
    return res;
  }
  throw new Error("주소가 너무 여러 번 옮겨졌어요");
}
async function readText(res) {
  const t = await res.text();
  if (t.length > MAX_BYTES) throw new Error("내용이 너무 커요");
  return t;
}

// ---------- 비밀값 보관 ----------
const aad = (app, kind) => `intg:${kind}:${app.meta("user") || ""}`;
function needKey(app, c) { if (!app.env.ATRIUM_KEY_SECRET || String(app.env.ATRIUM_KEY_SECRET).length < 16) throw new c.HttpError(503, "서버에 암호화 키(ATRIUM_KEY_SECRET)가 없어서 연결을 저장할 수 없어요. 운영자에게 알려 주세요"); }
function connRow(app, kind) { return app.sql.exec("SELECT * FROM intg_conns WHERE kind = ?", kind).toArray()[0] || null; }
async function saveConn(app, kind, secret, info) {
  const box = await encryptSecret(secret, app.env.ATRIUM_KEY_SECRET, aad(app, kind)), now = Date.now();
  app.sql.exec("INSERT INTO intg_conns(kind,box,info,status,created_at,updated_at) VALUES(?,?,?,'{}',?,?) ON CONFLICT(kind) DO UPDATE SET box=excluded.box, info=excluded.info, status='{}', updated_at=excluded.updated_at",
    kind, JSON.stringify(box), JSON.stringify(info), now, now);
}
async function openConn(app, kind) {
  const r = connRow(app, kind); if (!r) return null;
  const secret = await decryptSecret(jparse(r.box, {}), app.env.ATRIUM_KEY_SECRET, aad(app, kind));
  return { secret, info: jparse(r.info, {}), status: jparse(r.status, {}) };
}
const setStatus = (app, kind, st) => app.sql.exec("UPDATE intg_conns SET status = ? WHERE kind = ?", JSON.stringify(st), kind);

// ---------- #28 일정 종류 ----------
/** 제목 규칙이 있으면 그 종류(다른 파일에서 일정을 넣을 때 쓰라고 내보냄) */
export function ruleCategory(app, title) { return app.sql.exec("SELECT cat FROM intg_event_cats WHERE tkey = ?", catKey(title)).toArray()[0]?.cat || null; }
const catOf = (app, title, location) => ruleCategory(app, title) || guessEventCat(title, location);
function catRules(app) { return app.sql.exec("SELECT * FROM intg_event_cats ORDER BY at DESC").toArray().map(r => ({ title: r.title, category: r.cat, categoryName: EVENT_CATS[r.cat] || "기타", who: r.who, at: r.at })); }
function setTitleCat(app, actor, title, category, c) {
  const t = oneLine(title, 100), tkey = catKey(t), cat = validCat(category);
  if (!tkey) throw new c.HttpError(400, "title(일정 이름)이 필요해요");
  if (!cat) throw new c.HttpError(400, `category 는 ${Object.keys(EVENT_CATS).join(" · ")} · auto 중 하나예요`);
  const cur = app.sql.exec("SELECT * FROM intg_event_cats WHERE tkey = ?", tkey).toArray()[0];
  if (actor.type === "agent" && (cat === "auto" || (cur && cur.who !== `agent:${actor.id}`))) throw new c.HttpError(403, "이미 정해진 일정 종류는 주인만 바꿀 수 있어요");
  let updated = 0;
  app.tx(() => {
    if (cat === "auto") app.sql.exec("DELETE FROM intg_event_cats WHERE tkey = ?", tkey);
    else app.sql.exec("INSERT INTO intg_event_cats(tkey,title,cat,who,at) VALUES(?,?,?,?,?) ON CONFLICT(tkey) DO UPDATE SET title=excluded.title, cat=excluded.cat, who=excluded.who, at=excluded.at",
      tkey, t, cat, actor.type === "agent" ? `agent:${actor.id}` : "owner", Date.now());
    for (const r of app.sql.exec("SELECT id, title, location, category FROM events").toArray()) {
      if (catKey(r.title) !== tkey) continue;
      const next = cat === "auto" ? guessEventCat(r.title, r.location) : cat;
      if (next !== r.category) { app.sql.exec("UPDATE events SET category = ?, updated_at = ? WHERE id = ?", next, Date.now(), r.id); updated++; }
    }
    app.audit(actor, "events.category", { area: "schedule", detail: `"${t}" 일정 종류: ${cat === "auto" ? "자동(이름으로 짐작)" : EVENT_CATS[cat]} · 일정 ${updated}개 바뀜` });
  });
  const now = cat === "auto" ? guessEventCat(t) : cat;
  return { title: t, category: now, categoryName: EVENT_CATS[now], categoryAuto: cat === "auto", updated };
}
function setOneCat(app, id, category, c) {
  const r = app.sql.exec("SELECT * FROM events WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw new c.HttpError(404, "없는 일정이에요");
  const cat = validCat(category); if (!cat) throw new c.HttpError(400, `category 는 ${Object.keys(EVENT_CATS).join(" · ")} · auto 중 하나예요`);
  const next = cat === "auto" ? catOf(app, r.title, r.location) : cat;
  app.sql.exec("UPDATE events SET category = ?, updated_at = ? WHERE id = ?", next, Date.now(), r.id);
  app.audit(OWNER, "events.category", { area: "schedule", target: r.id, detail: `${whenText({ day: r.day, time: r.time })} ${r.title}: ${EVENT_CATS[next]}` });
  return app.shapeEvent(app.sql.exec("SELECT * FROM events WHERE id = ?", r.id).one());
}

// ---------- iCal 읽기 (기존 허브 parseIcs 를 옮김: 반복 일정·예외·시간대) ----------
const TZ = "Asia/Seoul";
const icsLines = (text) => String(text).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
const icsText = (v) => String(v || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim();
function validTz(tz) { if (!tz) return null; try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return null; } }
function tzOffsetMs(tz, utcMs) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(utcMs)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - utcMs;
}
function wallToUtc(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  if (tz === TZ) return guess - 9 * 3600e3;
  const o1 = tzOffsetMs(tz, guess); let utc = guess - o1;
  const o2 = tzOffsetMs(tz, utc); if (o2 !== o1) utc = guess - o2;
  return utc;
}
function icsProp(line) {
  const i = line.indexOf(":"); if (i < 0) return null;
  const parts = line.slice(0, i).split(";"), params = {};
  for (const p of parts.slice(1)) { const j = p.indexOf("="); if (j > 0) params[p.slice(0, j).toUpperCase()] = p.slice(j + 1).replace(/^"|"$/g, ""); }
  return { name: parts[0].toUpperCase(), params, value: line.slice(i + 1) };
}
function icsTime(value, params = {}) {
  const v = String(value || "").trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) return { allDay: true, y: +m[1], m: +m[2], d: +m[3] };
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(v);
  if (!m) return null;
  return { allDay: false, y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6], utc: m[7] === "Z", tz: validTz(params.TZID) || TZ };
}
const icsUtc = (t) => t.allDay ? dayMs(ymd(t.y, t.m, t.d)) : t.utc ? Date.UTC(t.y, t.m - 1, t.d, t.h, t.mi, t.s) : wallToUtc(t.y, t.m, t.d, t.h, t.mi, t.s, t.tz);
function isoDur(v) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(v || "").trim()); if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * ((+m[2] || 0) * 604800 + (+m[3] || 0) * 86400 + (+m[4] || 0) * 3600 + (+m[5] || 0) * 60 + (+m[6] || 0)) * 1000;
}
const WD = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
function rruleParse(v) { const r = {}; for (const kv of String(v).split(";")) { const [k, x] = kv.split("="); if (k && x) r[k.trim().toUpperCase()] = x.trim(); } return r; }
function rruleExpand(start, rule, untilMs, maxEnd, toUtc) {
  const freq = rule.FREQ, interval = Math.max(1, parseInt(rule.INTERVAL) || 1), count = parseInt(rule.COUNT) || 0;
  const base = Date.UTC(start.y, start.m - 1, start.d);
  const byday = (rule.BYDAY || "").split(",").filter(Boolean).map(x => { const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x.trim()); return m ? { n: m[1] ? +m[1] : 0, wd: WD[m[2]] } : null; }).filter(Boolean);
  const bymd = (rule.BYMONTHDAY || "").split(",").filter(Boolean).map(Number).filter(n => n && Math.abs(n) <= 31);
  const bymonth = (rule.BYMONTH || "").split(",").filter(Boolean).map(Number).filter(n => n >= 1 && n <= 12);
  const monthDays = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  const nthWeekday = (y, m, wd, nth) => {
    const dim = monthDays(y, m);
    if (nth > 0) { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); const d = 1 + ((wd - first + 7) % 7) + (nth - 1) * 7; return d <= dim ? d : null; }
    const last = new Date(Date.UTC(y, m - 1, dim)).getUTCDay(); const d = dim - ((last - wd + 7) % 7) + (nth + 1) * 7; return d >= 1 ? d : null;
  };
  const daysIn = (y, m) => {
    const dim = monthDays(y, m), ds = [];
    if (byday.length) for (const b of byday) { if (b.n) { const d = nthWeekday(y, m, b.wd, b.n); if (d) ds.push(d); } else for (let d = 1; d <= dim; d++) if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === b.wd) ds.push(d); }
    else if (bymd.length) for (const x of bymd) { const d = x > 0 ? x : dim + 1 + x; if (d >= 1 && d <= dim) ds.push(d); }
    else if (start.d <= dim) ds.push(start.d);
    return [...new Set(ds)].sort((a, b) => a - b);
  };
  const out = []; let n = 0, guard = 0;
  const push = (dayUtc) => {
    if (dayUtc < base) return true;
    const t = new Date(dayUtc), occ = { ...start, y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }, ms = toUtc(occ);
    if ((untilMs && ms > untilMs) || ms > maxEnd) return false;
    n++; out.push(occ);
    return !(count && n >= count);
  };
  if (freq === "DAILY") {
    for (let t = base; guard++ < 20000; t += interval * DAY_MS) { if (byday.length && !byday.some(b => b.wd === new Date(t).getUTCDay())) continue; if (!push(t)) break; }
  } else if (freq === "WEEKLY") {
    const days = (byday.length ? [...new Set(byday.map(b => b.wd))] : [new Date(base).getUTCDay()]).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const monday = base - ((new Date(base).getUTCDay() + 6) % 7) * DAY_MS;
    outer: for (let w = monday; guard++ < 5000; w += interval * 7 * DAY_MS) for (const wd of days) if (!push(w + ((wd + 6) % 7) * DAY_MS)) break outer;
  } else if (freq === "MONTHLY") {
    outer: for (let k = 0; guard++ < 2400; k += interval) {
      const y = start.y + Math.floor((start.m - 1 + k) / 12), m = ((start.m - 1 + k) % 12) + 1;
      if (Date.UTC(y, m - 1, 1) > maxEnd + 40 * DAY_MS) break;
      for (const d of daysIn(y, m)) if (!push(Date.UTC(y, m - 1, d))) break outer;
    }
  } else if (freq === "YEARLY") {
    outer: for (let k = 0; guard++ < 300; k += interval) {
      const y = start.y + k;
      if (Date.UTC(y, 0, 1) > maxEnd + 400 * DAY_MS) break;
      for (const m of (bymonth.length ? bymonth : [start.m]).sort((a, b) => a - b)) for (const d of (byday.length || bymd.length ? daysIn(y, m) : (start.d <= monthDays(y, m) ? [start.d] : []))) if (!push(Date.UTC(y, m - 1, d))) break outer;
    }
  } else out.push(start);
  return out;
}
/** ICS 글 → [{uid, title, day, time, endDay, endTime, location, note, desc}] (오늘 기준 앞 pastDays ~ 뒤 futureDays) */
export function parseIcs(text, nowMs = Date.now(), pastDays = PAST_DAYS, futureDays = FUTURE_DAYS) {
  const from = nowMs - pastDays * DAY_MS, to = nowMs + futureDays * DAY_MS;
  const evs = []; let cur = null;
  for (const line of icsLines(text)) {
    const L = line.trim();
    if (L === "BEGIN:VEVENT") { cur = { ex: [] }; continue; }
    if (L === "END:VEVENT") { if (cur) evs.push(cur); cur = null; continue; }
    if (!cur) continue;
    const p = icsProp(line); if (!p) continue;
    if (p.name === "UID") cur.uid = p.value.trim();
    else if (p.name === "SUMMARY") cur.title = icsText(p.value);
    else if (p.name === "LOCATION") cur.location = icsText(p.value);
    else if (p.name === "DESCRIPTION") cur.note = icsText(p.value);
    else if (p.name === "STATUS") cur.status = p.value.trim().toUpperCase();
    else if (p.name === "DTSTART") cur.start = icsTime(p.value, p.params);
    else if (p.name === "DTEND") cur.end = icsTime(p.value, p.params);
    else if (p.name === "DURATION") cur.dur = p.value.trim();
    else if (p.name === "RRULE") cur.rrule = rruleParse(p.value);
    else if (p.name === "EXDATE") { for (const v of p.value.split(",")) { const t = icsTime(v, p.params); if (t) cur.ex.push(icsUtc(t)); } }
    else if (p.name === "RECURRENCE-ID") { const t = icsTime(p.value, p.params); if (t) cur.rid = icsUtc(t); }
  }
  const overrides = new Set(evs.filter(e => e.rid != null && e.uid).map(e => e.uid + "@" + e.rid));
  const out = [];
  const emit = (e, startT, startMs, key) => {
    if (e.status === "CANCELLED") return;
    let durMs = e.end ? icsUtc(e.end) - icsUtc(e.start) : e.dur ? isoDur(e.dur) : (e.start.allDay ? DAY_MS : 0);
    if (!(durMs >= 0)) durMs = 0;
    if (startMs + durMs < from || startMs > to) return;
    const day = e.start.allDay ? ymd(startT.y, startT.m, startT.d) : kstDay(startMs);
    const time = e.start.allDay ? null : kstTime(startMs);
    let endDay = null, endTime = null;
    if (e.start.allDay) { const ed = addDays(day, Math.max(1, Math.round(durMs / DAY_MS)) - 1); if (ed !== day) endDay = ed; }
    else if (durMs > 0) { endDay = kstDay(startMs + durMs); endTime = kstTime(startMs + durMs); if (endDay === day) endDay = null; }
    out.push({ uid: String(key).slice(0, 300), title: (e.title || "(제목 없음)").slice(0, 200), day, time, endDay, endTime, location: (e.location || "").slice(0, 200), note: (e.note || "").slice(0, 1000) });
  };
  for (const e of evs) {
    if (!e.start) continue;
    if (e.rid != null) { emit(e, e.start, icsUtc(e.start), (e.uid || "") + "@" + e.rid); continue; }
    if (e.rrule) {
      let untilMs = null;
      if (e.rrule.UNTIL) { const t = icsTime(e.rrule.UNTIL); if (t) untilMs = t.allDay ? dayMs(ymd(t.y, t.m, t.d), "23:59") : icsUtc(t.utc ? t : { ...t, tz: e.start.tz }); }
      const ex = new Set(e.ex);
      for (const occ of rruleExpand(e.start, e.rrule, untilMs, to, icsUtc)) {
        const ms = icsUtc(occ);
        if (ex.has(ms) || overrides.has((e.uid || "") + "@" + ms)) continue;
        emit(e, occ, ms, (e.uid || "") + "@" + ms);
        if (out.length > MAX_EVENTS) break;
      }
    } else emit(e, e.start, icsUtc(e.start), e.uid || ("noid@" + icsUtc(e.start)));
    if (out.length > MAX_EVENTS) break;
  }
  return out;
}
async function getIcs(app, url, hosts) {
  const res = await fetchOut(app, url, { headers: { accept: "text/calendar, text/plain, */*", "user-agent": "Atrium-Calendar/1" } }, hosts);
  if (!res.ok) throw new Error(res.status === 404 ? "주소를 찾을 수 없어요(404). 주소를 다시 복사해 주세요" : `가져오기 실패(${res.status})`);
  const text = await readText(res);
  if (!/BEGIN:VCALENDAR/.test(text)) throw new Error("iCal(ICS) 주소가 아니에요");
  return text;
}

// ---------- #30 한국 공휴일 ----------
const holidayOn = (app) => app.meta("intg_holiday_on") !== "0";
const holidayStatus = (app) => jparse(app.meta("intg_holiday_status"), {});
async function syncHolidays(app) {
  if (app.intgHoliday) return app.intgHoliday;
  const run = (async () => {
    const at = Date.now(); let st;
    try {
      const text = await getIcs(app, testBase(app.env, "HOLIDAY_ICS", HOLIDAY_ICS), HOSTS.holiday);
      const rows = [];
      for (const e of parseIcs(text, at, 400, 400)) {
        if (/기념일/.test(e.note) && !/공휴일/.test(e.note)) continue; // 구글 공휴일 달력의 "기념일"(쉬는 날 아님)은 뺀다
        const name = oneLine(e.title, 60); if (!name) continue;
        for (let d = e.day, i = 0; i < 10; d = addDays(d, 1), i++) { rows.push([d, name]); if (!e.endDay || d >= e.endDay) break; }
      }
      app.tx(() => { app.sql.exec("DELETE FROM intg_holidays"); for (const [d, n] of rows) app.sql.exec("INSERT OR IGNORE INTO intg_holidays(day,name) VALUES(?,?)", d, n); });
      st = { at, ok: true, count: rows.length };
    } catch (e) { st = { ...holidayStatus(app), at, ok: false, error: String(e && e.message || e).slice(0, 160) }; }
    app.meta("intg_holiday_status", JSON.stringify(st));
    return st;
  })();
  app.intgHoliday = run;
  try { return await run; } finally { app.intgHoliday = null; }
}
const holidayDue = (app) => { const st = holidayStatus(app); return holidayOn(app) && (!st.at || Date.now() - st.at > (st.ok ? HOLIDAY_EVERY : HOLIDAY_RETRY)); };
function holidaysIn(app, from, to) { return app.sql.exec("SELECT day, name FROM intg_holidays WHERE day >= ? AND day <= ? ORDER BY day, name", from, to).toArray().map(r => ({ day: r.day, name: r.name })); }
function holidayView(app) { const st = holidayStatus(app); return { on: holidayOn(app), lastSync: st.at || null, ok: st.ok ?? null, count: st.count ?? null, error: st.error || null }; }

// ---------- #29 구글 캘린더 ----------
function gcalView(app) {
  const r = connRow(app, "gcal"); if (!r) return { connected: false };
  const info = jparse(r.info, {}), st = jparse(r.status, {});
  return { connected: true, mode: info.mode, hint: info.hint, account: info.account || null, calId: info.calId || null, write: !!info.write, pushError: st.pushError || null, since: r.created_at,
    lastSync: st.at || null, ok: st.ok ?? null, count: st.count ?? null, added: st.added ?? null, updated: st.updated ?? null, removed: st.removed ?? null, duplicates: st.dup ?? null, error: st.error || null };
}
function cleanIcsUrl(app, u) {
  let s = String(u ?? "").trim().replace(/^webcal:/i, "https:");
  if (!s) return null;
  try { s = new URL(s).toString(); } catch { return null; }
  return outboundOk(s, app.env, HOSTS.ics) ? s : null;
}
const pemToDer = (pem) => Uint8Array.from(atob(String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), c => c.charCodeAt(0));
async function gToken(app, sa, write = false) {
  const tokenUrl = testBase(app.env, "GCAL_TOKEN_URL", GCAL_TOKEN), te = new TextEncoder(), now = Math.floor(Date.now() / 1000);
  const head = b64u(te.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = b64u(te.encode(JSON.stringify({ iss: sa.client_email, scope: write ? GCAL_SCOPE_RW : GCAL_SCOPE, aud: tokenUrl, iat: now, exp: now + 3600 })));
  let key;
  try { key = await crypto.subtle.importKey("pkcs8", pemToDer(sa.private_key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]); }
  catch { throw new Error("서비스 계정 키(private_key)를 읽지 못했어요. JSON 키 파일 내용을 그대로 붙여 넣어 주세요"); }
  const sig = b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, te.encode(head + "." + claims))));
  const res = await fetchOut(app, tokenUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${head}.${claims}.${sig}` }, HOSTS.gtoken);
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`구글 로그인 실패: ${oneLine(j.error_description || j.error || res.status, 120)}`);
  return j.access_token;
}
async function gList(app, sa, calId, params, write = false) {
  const token = await gToken(app, sa, write), base = testBase(app.env, "GCAL_API_BASE", GCAL_API);
  const res = await fetchOut(app, `${base}/calendars/${encodeURIComponent(calId)}/events?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } }, HOSTS.gapi);
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(oneLine(j.error?.message || `구글 캘린더 오류(${res.status})`, 160)); e.status = res.status; throw e; }
  return j;
}
/** 쓰기(연결 때 write 를 켠 서비스 계정만): POST · PATCH · DELETE */
async function gApi(app, conn, method, path, body) {
  const sa = jparse(conn.secret, {}), token = await gToken(app, sa, true), base = testBase(app.env, "GCAL_API_BASE", GCAL_API);
  const res = await fetchOut(app, `${base}/calendars/${encodeURIComponent(conn.info.calId)}/events${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }, HOSTS.gapi);
  const j = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(oneLine(j.error?.message || `구글 캘린더 오류(${res.status})`, 160)); e.status = res.status; throw e; }
  return j;
}
const kstIso = (ms) => `${kstDay(ms)}T${kstTime(ms)}:00+09:00`;
function gBody(r) {
  const base = { summary: r.title, location: r.location || "", description: r.note || "", extendedProperties: { private: { atriumId: String(r.id) } } };
  if (!r.time) return { ...base, start: { date: r.day }, end: { date: addDays(r.day, 1) } };
  const s = dayMs(r.day, r.time), e = r.end_time && r.end_time > r.time ? dayMs(r.day, r.end_time) : s + 3600000;
  return { ...base, start: { dateTime: kstIso(s), timeZone: "Asia/Seoul" }, end: { dateTime: kstIso(e), timeZone: "Asia/Seoul" } };
}
const pushErr = (app, msg) => { const r = connRow(app, "gcal"); if (!r) return; const st = jparse(r.status, {}); if (msg) st.pushError = `${new Date().toISOString().slice(0, 16)} ${oneLine(msg, 200)}`; else delete st.pushError; setStatus(app, "gcal", st); };
async function writeConn(app) { const r = connRow(app, "gcal"); if (!r || !jparse(r.info, {}).write) return null; return openConn(app, "gcal"); }
async function gPush(app, id) {
  const conn = await writeConn(app); if (!conn) return;
  const r = app.sql.exec("SELECT * FROM events WHERE id = ? AND status = 'confirmed' AND source != 'google'", id).toArray()[0]; if (!r) return;
  const link = app.sql.exec("SELECT gid FROM intg_gmap WHERE event_id = ?", id).toArray()[0];
  try {
    let g = null;
    if (link) {
      try { g = await gApi(app, conn, "PATCH", `/${encodeURIComponent(link.gid)}`, gBody(r)); }
      catch (e) { if (e.status !== 404 && e.status !== 410) throw e; app.sql.exec("DELETE FROM intg_gmap WHERE event_id = ?", id); }
    }
    if (!g) g = await gApi(app, conn, "POST", "", gBody(r));
    if (!app.sql.exec("SELECT 1 FROM events WHERE id = ?", id).toArray()[0]) { await gApi(app, conn, "DELETE", `/${encodeURIComponent(g.id)}`).catch(() => {}); return; } // 그 사이 지움
    app.sql.exec("INSERT OR REPLACE INTO intg_gmap(event_id, gid, at) VALUES(?,?,?)", id, String(g.id), Date.now());
    pushErr(app, null);
  } catch (e) { pushErr(app, e.message); }
}
async function gUnpush(app, gid) {
  const conn = await writeConn(app); if (!conn) return;
  try { await gApi(app, conn, "DELETE", `/${encodeURIComponent(gid)}`); pushErr(app, null); }
  catch (e) { if (e.status !== 404 && e.status !== 410) pushErr(app, e.message); }
}
/** app.js 가 일정을 넣고·고치고·확정하고·지운 뒤 부른다(기다리지 않음). kind: "save" | "delete". 지우기는 지우기 전에 불러야 짝(gid)을 안다 */
export function onEventChange(app, kind, id) {
  if (!connRow(app, "gcal") || !jparse(connRow(app, "gcal").info, {}).write) return null;
  if (kind === "delete") {
    const link = app.sql.exec("SELECT gid FROM intg_gmap WHERE event_id = ?", id).toArray()[0]; if (!link) return null;
    app.sql.exec("DELETE FROM intg_gmap WHERE event_id = ?", id);
    return gUnpush(app, link.gid);
  }
  return gPush(app, id);
}
function gItem(it) {
  if (!it || it.status === "cancelled" || !it.start) return null;
  let day, time = null, endTime = null, endDay = null;
  if (it.start.date) { day = validDay(it.start.date); const ed = it.end?.date ? addDays(it.end.date, -1) : null; if (ed && ed !== day) endDay = ed; }
  else if (it.start.dateTime) {
    const s = Date.parse(it.start.dateTime); if (!Number.isFinite(s)) return null; day = kstDay(s); time = kstTime(s);
    const e = Date.parse(it.end?.dateTime || ""); if (Number.isFinite(e) && e > s) { if (kstDay(e) === day) endTime = kstTime(e); else endDay = kstDay(e); }
  }
  if (!day) return null;
  return { uid: String(it.id || "").slice(0, 300), title: oneLine(it.summary || "(제목 없음)", 200), day, time, endTime, endDay, location: oneLine(it.location, 200), note: String(it.description || "").slice(0, 1000) };
}
async function gcalFetch(app, conn) {
  const now = Date.now();
  if (conn.info.mode === "ics") return parseIcs(await getIcs(app, conn.secret, HOSTS.ics), now);
  const sa = jparse(conn.secret, {}), out = [];
  let pageToken = null;
  for (let page = 0; page < 10; page++) {
    const j = await gList(app, sa, conn.info.calId, { singleEvents: "true", orderBy: "startTime", maxResults: "500", timeMin: new Date(now - PAST_DAYS * DAY_MS).toISOString(), timeMax: new Date(now + FUTURE_DAYS * DAY_MS).toISOString(), ...(pageToken ? { pageToken } : {}) }, !!conn.info.write);
    for (const it of j.items || []) { const e = gItem(it); if (e) out.push(e); }
    if (!j.nextPageToken || out.length > MAX_EVENTS) break;
    pageToken = j.nextPageToken;
  }
  return out;
}
/** 가져온 일정을 events 표에 source='google' 로. 같은 uid 는 고치고, 사라진 것은 지우고, 이미 있는 같은 일정(sameEvent)은 넣지 않는다 */
function applyGoogle(app, items) {
  const now = Date.now(), seen = new Set(); let added = 0, updated = 0, removed = 0, dup = 0;
  app.tx(() => {
    const mapped = new Map(app.sql.exec("SELECT uid, ref_id FROM intg_ext WHERE src = 'gcal'").toArray().map(r => [r.uid, r.ref_id]));
    const own = new Map(app.sql.exec("SELECT event_id, gid, at FROM intg_gmap").toArray().map(r => [r.gid, r])), ownSeen = new Set();
    for (const e of items.slice(0, MAX_EVENTS)) {
      if (!e.uid || seen.has(e.uid)) continue;
      if (own.has(e.uid)) { // Atrium 이 구글에 넣은 일정: 구글에서 고친 내용(이름·날짜·시간·장소)을 따라간다
        ownSeen.add(e.uid);
        const mine = app.sql.exec("SELECT * FROM events WHERE id = ?", own.get(e.uid).event_id).toArray()[0];
        const time = e.time ? validTime(e.time) : null, endTime = time && !e.endDay && e.endTime && e.endTime > time ? validTime(e.endTime) : null, title = oneLine(e.title, 100) || "(제목 없음)", location = oneLine(e.location, 100);
        if (mine && (mine.title !== title || mine.day !== e.day || (mine.time || null) !== time || (mine.end_time || null) !== endTime || (mine.location || "") !== location)) {
          app.sql.exec("UPDATE events SET title=?, day=?, time=?, end_time=?, location=?, reminded_at=NULL, updated_at=? WHERE id=?", title, e.day, time, endTime, location, now, mine.id); updated++;
        }
        continue;
      }
      seen.add(e.uid);
      const title = oneLine(e.title, 100) || "(제목 없음)", time = e.time ? validTime(e.time) : null, endTime = time && e.endTime && e.endTime > time ? validTime(e.endTime) : null;
      const location = oneLine(e.location, 100), note = String(e.note || "").slice(0, 1000), category = catOf(app, title, location);
      const refId = mapped.get(e.uid), cur = refId ? app.sql.exec("SELECT * FROM events WHERE id = ? AND source = 'google'", refId).toArray()[0] : null;
      if (cur) {
        if (cur.title !== title || cur.day !== e.day || (cur.time || null) !== time || (cur.end_time || null) !== endTime || cur.location !== location || cur.note !== note) {
          app.sql.exec("UPDATE events SET title=?, day=?, time=?, end_time=?, location=?, note=?, category=?, updated_at=? WHERE id=?", title, e.day, time, endTime, location, note, category, now, cur.id);
          updated++;
        }
        continue;
      }
      const same = app.sql.exec("SELECT * FROM events WHERE day = ? AND status = 'confirmed'", e.day).toArray().find(r => sameEvent({ day: r.day, time: r.time, title: r.title }, { day: e.day, time, title }));
      if (same) { dup++; if (refId) app.sql.exec("DELETE FROM intg_ext WHERE src = 'gcal' AND uid = ?", e.uid); continue; }
      const r = app.sql.exec("INSERT INTO events(title,day,time,end_time,location,note,remind_min,category,status,source,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,NULL,?,'confirmed','google','구글 캘린더',?,?) RETURNING id",
        title, e.day, time, endTime, location, note, category, now, now).one();
      app.sql.exec("INSERT INTO intg_ext(src,uid,ref_id,at) VALUES('gcal',?,?,?) ON CONFLICT(src,uid) DO UPDATE SET ref_id=excluded.ref_id, at=excluded.at", e.uid, r.id, now);
      added++;
    }
    // 구글에서 지운 Atrium 일정: 다 읽었을 때만, 이번 가져오기 전에 이어진 것만, 가져온 기간 안의 것만 지운다
    if (items.length < MAX_EVENTS) for (const [gid, m] of own) {
      if (ownSeen.has(gid) || m.at >= now) continue;
      app.sql.exec("DELETE FROM intg_gmap WHERE event_id = ?", m.event_id);
      const ev = app.sql.exec("SELECT id, day, time, title FROM events WHERE id = ?", m.event_id).toArray()[0]; if (!ev) continue;
      const ms = dayMs(ev.day, ev.time);
      if (ms > now - (PAST_DAYS - 1) * DAY_MS && ms < now + (FUTURE_DAYS - 1) * DAY_MS) {
        app.sql.exec("DELETE FROM events WHERE id = ?", ev.id); removed++;
        app.audit({ type: "system", id: null, name: "구글 캘린더" }, "events.delete", { area: "schedule", target: ev.id, detail: `구글에서 지움: ${ev.title}` });
      }
    }
    for (const [uid, refId] of mapped) {
      if (seen.has(uid)) continue;
      removed += app.sql.exec("DELETE FROM events WHERE id = ? AND source = 'google'", refId).rowsWritten || 0;
      app.sql.exec("DELETE FROM intg_ext WHERE src = 'gcal' AND uid = ?", uid);
    }
  });
  return { count: seen.size, added, updated, removed, dup };
}
async function syncGcal(app) {
  if (app.intgGcal) return app.intgGcal;
  const run = (async () => {
    const at = Date.now(); let st;
    try {
      const conn = await openConn(app, "gcal"); if (!conn) return { ok: false, error: "구글 캘린더가 연결돼 있지 않아요" };
      st = { at, ok: true, ...applyGoogle(app, await gcalFetch(app, conn)) };
    } catch (e) { st = { at, ok: false, error: String(e && e.message || e).slice(0, 200) }; }
    setStatus(app, "gcal", st);
    if (st.ok) app.audit(OWNER, "intg.gcal.sync", { area: "schedule", detail: `구글 캘린더 가져옴: 새 ${st.added} · 바뀜 ${st.updated} · 지움 ${st.removed} · 같은 일정 ${st.dup}` });
    return st;
  })();
  app.intgGcal = run;
  try { return await run; } finally { app.intgGcal = null; }
}
async function connectGcal(app, b, c) {
  needKey(app, c);
  const mode = b.mode === "api" || b.key ? "api" : "ics";
  let secret, info;
  if (mode === "ics") {
    const url = cleanIcsUrl(app, b.url);
    if (!url) throw new c.HttpError(400, "구글 캘린더 설정 → 캘린더 통합 → \"iCal 형식의 비공개 주소\"(https://calendar.google.com/… .ics)를 붙여 넣어 주세요");
    try { await getIcs(app, url, HOSTS.ics); } catch (e) { throw new c.HttpError(400, `주소를 확인하지 못했어요: ${e.message}`); }
    const tail = new URL(url).pathname.split("/").filter(Boolean);
    secret = url; info = { mode, hint: `${new URL(url).host} · 끝 ${last4(tail.at(-2) || "") || "…"}` };
  } else {
    let sa = b.key;
    if (typeof sa === "string") { try { sa = JSON.parse(sa); } catch { throw new c.HttpError(400, "서비스 계정 키는 구글에서 받은 JSON 파일 내용 전체예요"); } }
    if (!sa || sa.type !== "service_account" || !/^[^\s@]+@[^\s@]+$/.test(sa.client_email || "") || !/-----BEGIN PRIVATE KEY-----/.test(sa.private_key || "")) throw new c.HttpError(400, "서비스 계정 키(JSON)가 아니에요. type 이 service_account 인 키 파일을 넣어 주세요");
    const calId = oneLine(b.calId, 200);
    if (!/^[^\s@]+@[^\s@]+$/.test(calId)) throw new c.HttpError(400, "캘린더 ID 는 지메일 주소(또는 캘린더 설정의 '캘린더 ID')예요");
    const slim = { type: "service_account", client_email: String(sa.client_email), private_key: String(sa.private_key) }, write = b.write === true;
    try { await gList(app, slim, calId, { maxResults: "1" }, write); }
    catch (e) {
      if (e.status === 404 || e.status === 403) throw new c.HttpError(400, `캘린더를 서비스 계정에 공유해 주세요: 구글 캘린더 → 설정 → ${calId} → 특정 사용자와 공유 → ${slim.client_email} 추가 → 권한 "${write ? "일정 변경" : "모든 일정 세부정보 보기"}". (${e.message})`);
      throw new c.HttpError(400, e.message);
    }
    secret = JSON.stringify(slim); info = { mode, account: slim.client_email, calId, write, hint: `서비스 계정 ${slim.client_email}` };
  }
  await saveConn(app, "gcal", secret, info);
  app.audit(OWNER, "intg.gcal.connect", { area: "schedule", detail: `구글 캘린더 연결 (${mode === "api" ? "서비스 계정" : "비공개 iCal 주소"}, ${info.write ? "읽기 + Atrium 일정 쓰기" : "읽기만"})` });
  const sync = await syncGcal(app);
  return { gcal: gcalView(app), sync };
}
function disconnectGcal(app, removeEvents) {
  let removed = 0;
  app.tx(() => {
    if (removeEvents) { for (const r of app.sql.exec("SELECT ref_id FROM intg_ext WHERE src = 'gcal'").toArray()) removed += app.sql.exec("DELETE FROM events WHERE id = ? AND source = 'google'", r.ref_id).rowsWritten || 0; }
    app.sql.exec("DELETE FROM intg_ext WHERE src = 'gcal'");
    app.sql.exec("DELETE FROM intg_gmap");
    app.sql.exec("DELETE FROM intg_conns WHERE kind = 'gcal'");
    app.audit(OWNER, "intg.gcal.disconnect", { area: "schedule", detail: `구글 캘린더 연결 끊음 · 저장한 키 지움${removeEvents ? ` · 가져온 일정 ${removed}개 지움` : " · 가져온 일정은 남김"}` });
  });
  return removed;
}

// ---------- #32 노션 가계부 ----------
const NOTION_PROPS = { title: ["내용", "이름", "Name", "제목"], date: ["날짜", "Date", "일자"], amount: ["금액", "Amount", "가격"], kind: ["구분", "종류", "Type"], category: ["카테고리", "분류", "Category"], account: ["계좌", "Account"], note: ["메모", "Note", "비고"] };
const NOTION_TYPES = { title: ["title"], date: ["date"], amount: ["number"], kind: ["select", "status"], category: ["select"], account: ["select", "rich_text"], note: ["rich_text"] };
const notionId = (s) => { const m = String(s || "").replace(/-/g, "").match(/[0-9a-f]{32}/i); return m ? m[0].toLowerCase() : null; };
const ntext = (arr) => (arr || []).map(t => t.plain_text ?? t.text?.content ?? "").join("");
const BAL_PROPS = { title: ["계좌", "이름", "Name"], amount: ["현재 잔액", "잔액", "금액", "Balance"], date: ["기준 시각", "기준시각", "날짜", "Date"] };
const BAL_TYPES = { title: ["title"], amount: ["number"], date: ["date", "last_edited_time"] };
function balView(app, info) {
  if (!info.bal) return null;
  const items = app.sql.exec("SELECT name, amount, at FROM intg_nbal ORDER BY name").toArray().map(r => ({ name: r.name, amount: r.amount, at: r.at }));
  return { dbTitle: info.bal.title, items, total: items.reduce((n, r) => n + r.amount, 0), at: items.length ? Math.max(...items.map(r => r.at || 0)) || null : null };
}
function notionView(app) {
  const r = connRow(app, "notion"); if (!r) return { connected: false };
  const info = jparse(r.info, {}), st = jparse(r.status, {});
  return { connected: true, dbTitle: info.title || null, write: !!info.write, pushError: st.pushError || null, balances: balView(app, info), balError: st.balError || null, tokenLast4: info.last4 || null, columns: info.props ? Object.fromEntries(Object.entries(info.props).map(([k, v]) => [k, v.name])) : {}, since: r.created_at,
    lastSync: st.at || null, ok: st.ok ?? null, count: st.count ?? null, added: st.added ?? null, updated: st.updated ?? null, skipped: st.skipped ?? null, error: st.error || null };
}
async function notionApi(app, token, method, path, body) {
  const res = await fetchOut(app, testBase(app.env, "NOTION_API_BASE", NOTION_API) + path, { method, headers: { Authorization: "Bearer " + token, "Notion-Version": NOTION_VERSION, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }, HOSTS.notion);
  const d = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(res.status === 401 ? "노션 연결 토큰이 틀렸거나 지워졌어요"
      : res.status === 404 ? "가계부 데이터베이스를 이 통합에 연결하지 않았어요. 노션 가계부 오른쪽 위 ⋯ → 연결 → 만든 통합을 추가해 주세요"
      : res.status === 429 ? "노션이 잠시 요청을 막았어요. 조금 뒤에 다시 해 주세요" : `노션 오류 ${res.status}: ${oneLine(d.message, 120)}`);
    e.status = res.status; throw e;
  }
  return d;
}
function notionMapProps(props) {
  const map = {};
  for (const [k, names] of Object.entries(NOTION_PROPS)) {
    const ok = (p) => p && NOTION_TYPES[k].includes(p.type);
    let hit = names.map(n => props[n]).find(ok);
    if (!hit && (k === "title" || k === "date" || k === "amount")) hit = Object.values(props).find(ok);
    if (hit) map[k] = { name: hit.name, type: hit.type };
  }
  return map;
}
function notionRow(page, props) {
  const p = page.properties || {}, val = (k) => props[k] ? p[props[k].name] : null;
  const amt = val("amount")?.number; if (amt == null || !Number.isFinite(amt) || amt === 0) return null;
  const ds = val("date")?.date?.start; if (!ds) return null;
  let day = validDay(ds.slice(0, 10));
  if (ds.includes("T")) { const ms = Date.parse(ds); if (!Number.isFinite(ms)) return null; day = kstDay(ms); }
  if (!day) return null;
  const sel = (k) => { const v = val(k); return v?.select?.name || v?.status?.name || (v?.rich_text ? ntext(v.rich_text) : "") || ""; };
  const kind = txnKind(sel("kind")) || "out"; // 구분 칸이 없거나 모르는 값이면 지출
  const memo = oneLine(ntext(val("title")?.title), 60);
  return { uid: notionId(page.id), day, kind, amount: Math.round(Math.abs(amt)), category: oneLine(sel("category"), 20) || guessCat(kind, memo), memo, account: oneLine(sel("account"), 30) };
}
/** 같은 통합에 연결된 "계좌 잔액" 데이터베이스(이름에 "잔액") 찾기. 없으면 null */
async function findBalances(app, token, ledgerDb) {
  const s = await notionApi(app, token, "POST", "/search", { query: "잔액", filter: { property: "object", value: "database" }, page_size: 20 });
  const hit = (s.results || []).find(d => /잔액/.test(ntext(d.title)) && notionId(d.id) !== ledgerDb); if (!hit) return null;
  const id = notionId(hit.id), meta = await notionApi(app, token, "GET", "/databases/" + id), P = meta.properties || {}, props = {};
  for (const [k, names] of Object.entries(BAL_PROPS)) {
    const ok = (x) => x && BAL_TYPES[k].includes(x.type);
    const h = names.map(n => P[n]).find(ok) || (k !== "date" ? Object.values(P).find(ok) : null);
    if (h) props[k] = h.name;
  }
  return props.title && props.amount ? { db: id, title: oneLine(ntext(meta.title), 60) || "계좌 잔액", props } : null;
}
async function syncBalances(app, conn) {
  const info = conn.info;
  if (!info.bal) {
    if (Date.now() - (info.balLook || 0) < 6 * 3600000) return;
    info.balLook = Date.now();
    info.bal = await findBalances(app, conn.secret, info.db).catch(() => null) || undefined;
    app.sql.exec("UPDATE intg_conns SET info = ? WHERE kind = 'notion'", JSON.stringify(info));
    if (!info.bal) return;
  }
  const d = await notionApi(app, conn.secret, "POST", `/databases/${info.bal.db}/query`, { page_size: 100 }), now = Date.now(), P = info.bal.props, rows = [];
  for (const pg of d.results || []) {
    if (pg.archived || pg.in_trash) continue;
    const x = pg.properties || {}, name = oneLine(ntext(x[P.title]?.title), 60), amt = x[P.amount]?.number;
    if (!name || amt == null || !Number.isFinite(amt)) continue;
    const ds = P.date ? (x[P.date]?.date?.start || x[P.date]?.last_edited_time) : null;
    rows.push([notionId(pg.id), name, Math.round(amt), (ds && Date.parse(ds)) || Date.parse(pg.last_edited_time || "") || null]);
  }
  app.tx(() => { app.sql.exec("DELETE FROM intg_nbal"); for (const r of rows) app.sql.exec("INSERT INTO intg_nbal(page_id,name,amount,at,synced_at) VALUES(?,?,?,?,?)", ...r, now); });
}
/** app.js 가 장부 줄을 확정한 뒤 부른다(기다리지 않음): 노션 쓰기를 켰으면 노션 가계부에 추가만 */
export function onTxnPosted(app, id) {
  const row = connRow(app, "notion"); if (!row || !jparse(row.info, {}).write) return null;
  return notionPush(app, id);
}
const KIND_KO = { in: "수입", out: "지출", transfer: "이체" };
async function notionPush(app, id) {
  const conn = await openConn(app, "notion"); if (!conn || !conn.info.write) return;
  const r = app.sql.exec("SELECT * FROM txns WHERE id = ? AND status = 'posted'", id).toArray()[0]; if (!r || r.source === "notion") return;
  if (app.sql.exec("SELECT 1 FROM intg_ext WHERE src = 'notion' AND ref_id = ?", id).toArray()[0]) return;
  const acc = app.sql.exec("SELECT name FROM accounts WHERE id = ?", r.account_id).toArray()[0]?.name || "";
  const P = conn.info.props || {}, props = {}, rt = (x) => [{ type: "text", text: { content: String(x || "").slice(0, 1900) } }];
  const set = (k, v) => { if (P[k]) props[P[k].name] = v(P[k].type); };
  set("title", () => ({ title: rt(r.memo || r.category) }));
  set("date", () => ({ date: { start: r.day } }));
  set("amount", () => ({ number: r.amount }));
  set("kind", (ty) => ty === "status" ? { status: { name: KIND_KO[r.kind] } } : { select: { name: KIND_KO[r.kind] } });
  if (r.category) set("category", () => ({ select: { name: r.category } }));
  if (acc) set("account", (ty) => ty === "select" ? { select: { name: acc } } : { rich_text: rt(acc) });
  const st = () => jparse(connRow(app, "notion")?.status, {});
  try {
    const pg = await notionApi(app, conn.secret, "POST", "/pages", { parent: { database_id: conn.info.db }, properties: props });
    const pid = notionId(pg.id), now = Date.now();
    app.tx(() => {
      if (app.sql.exec("SELECT 1 FROM intg_ext WHERE src = 'notion' AND uid = ?", pid).toArray()[0]) app.sql.exec("DELETE FROM txns WHERE id = ?", id); // 그 사이 가져오기가 먼저 넣음 → 이 줄은 지움(중복 방지)
      else { app.sql.exec("INSERT INTO intg_ext(src,uid,ref_id,at) VALUES('notion',?,?,?)", pid, id, now); app.sql.exec("UPDATE txns SET source = 'notion', updated_at = ? WHERE id = ?", now, id); }
    });
    const s2 = st(); delete s2.pushError; setStatus(app, "notion", s2);
  } catch (e) { const s2 = st(); s2.pushError = `${new Date().toISOString().slice(0, 16)} ${oneLine(e.message, 200)}`; setStatus(app, "notion", s2); }
}
async function connectNotion(app, b, c) {
  needKey(app, c);
  const token = String(b.token || "").trim();
  if (!/^(ntn_|secret_)[A-Za-z0-9]{20,}$/.test(token)) throw new c.HttpError(400, "노션 내부 통합 토큰(ntn_ 또는 secret_ 으로 시작)을 붙여 넣어 주세요");
  let db = notionId(b.db);
  const name = oneLine(b.dbName, 40) || "가계부";
  try {
    if (!db) {
      const s = await notionApi(app, token, "POST", "/search", { query: name, filter: { property: "object", value: "database" }, page_size: 20 });
      const hit = (s.results || []).find(d => ntext(d.title).includes(name)) || (s.results || [])[0];
      if (!hit) throw new c.HttpError(400, `이 통합에 연결된 "${name}" 데이터베이스가 없어요. 노션 가계부 오른쪽 위 ⋯ → 연결 → 만든 통합을 추가한 뒤 다시 해 주세요`);
      db = notionId(hit.id);
    }
    const meta = await notionApi(app, token, "GET", "/databases/" + db);
    const props = notionMapProps(meta.properties || {});
    if (!props.title || !props.date || !props.amount) throw new c.HttpError(400, "가계부 데이터베이스에 제목·날짜·숫자(금액) 칸이 있어야 해요");
    const bal = await findBalances(app, token, db).catch(() => null);
    await saveConn(app, "notion", token, { db, title: oneLine(ntext(meta.title), 60) || name, props, last4: last4(token), write: b.write === true, ...(bal ? { bal } : {}), balLook: Date.now() });
  } catch (e) { if (e instanceof c.HttpError) throw e; throw new c.HttpError(400, e.message); }
  app.audit(OWNER, "intg.notion.connect", { area: "money", detail: `노션 가계부 연결 (${b.write === true ? "읽기 + 확정한 줄 추가" : "읽기만"}, 토큰 끝 ${last4(token)})` });
  const sync = await syncNotion(app);
  return { notion: notionView(app), sync };
}
async function syncNotion(app) {
  if (app.intgNotion) return app.intgNotion;
  const run = (async () => {
    const at = Date.now(); let st;
    try {
      const conn = await openConn(app, "notion"); if (!conn) return { ok: false, error: "노션이 연결돼 있지 않아요" };
      const rows = []; let cursor = null;
      for (let page = 0; page < 20; page++) {
        const d = await notionApi(app, conn.secret, "POST", `/databases/${conn.info.db}/query`, { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) });
        for (const pg of d.results || []) { if (pg.archived || pg.in_trash) continue; const r = notionRow(pg, conn.info.props || {}); if (r && r.uid) rows.push(r); }
        if (!d.has_more) break;
        cursor = d.next_cursor;
      }
      st = { at, ok: true, ...applyNotion(app, rows) };
      try { await syncBalances(app, conn); } catch (e) { st.balError = oneLine(e.message, 200); }
      const prev = jparse(connRow(app, "notion")?.status, {}); if (prev.pushError) st.pushError = prev.pushError;
    } catch (e) { st = { at, ok: false, error: String(e && e.message || e).slice(0, 200) }; }
    setStatus(app, "notion", st);
    if (st.ok) app.audit(OWNER, "intg.notion.sync", { area: "money", detail: `노션 가계부 가져옴: 새 ${st.added} · 바뀜 ${st.updated} · 건너뜀 ${st.skipped}` });
    return st;
  })();
  app.intgNotion = run;
  try { return await run; } finally { app.intgNotion = null; }
}
function applyNotion(app, rows) {
  const now = Date.now(); let added = 0, updated = 0, skipped = 0;
  app.tx(() => {
    let accs = app.sql.exec("SELECT id, name, type FROM accounts ORDER BY id").toArray();
    if (!accs.length) { app.sql.exec("INSERT INTO accounts(name,type,opening,created_at) VALUES('노션 가계부','bank',0,?)", now); accs = app.sql.exec("SELECT id, name, type FROM accounts ORDER BY id").toArray(); }
    const norm = (s) => String(s || "").replace(/\s+/g, "").toLowerCase();
    const pickAcc = (r) => (r.account && accs.find(a => norm(a.name) === norm(r.account))) || accs.find(a => a.type === (r.kind === "in" ? "bank" : "card")) || accs[0];
    for (const r of rows) {
      if (r.kind === "transfer") { skipped++; continue; } // 이체는 받는 계좌를 알 수 없어 가져오지 않는다
      const map = app.sql.exec("SELECT ref_id FROM intg_ext WHERE src = 'notion' AND uid = ?", r.uid).toArray()[0];
      const cur = map ? app.sql.exec("SELECT * FROM txns WHERE id = ? AND source = 'notion'", map.ref_id).toArray()[0] : null;
      if (cur) {
        if (cur.day !== r.day || cur.kind !== r.kind || cur.amount !== r.amount || cur.category !== r.category || cur.memo !== r.memo) {
          app.sql.exec("UPDATE txns SET day=?, kind=?, amount=?, category=?, memo=?, updated_at=? WHERE id=?", r.day, r.kind, r.amount, r.category, r.memo, now, cur.id);
          updated++;
        }
        continue;
      }
      const acc = pickAcc(r);
      const t = app.sql.exec("INSERT INTO txns(day,kind,amount,account_id,to_account_id,category,memo,status,source,created_by,created_at,updated_at) VALUES(?,?,?,?,NULL,?,?,'posted','notion','노션',?,?) RETURNING id",
        r.day, r.kind, r.amount, acc.id, r.category, r.memo, now, now).one();
      app.sql.exec("INSERT INTO intg_ext(src,uid,ref_id,at) VALUES('notion',?,?,?) ON CONFLICT(src,uid) DO UPDATE SET ref_id=excluded.ref_id, at=excluded.at", r.uid, t.id, now);
      added++;
    }
  });
  return { count: rows.length, added, updated, skipped };
}
function disconnectNotion(app) {
  app.tx(() => {
    app.sql.exec("DELETE FROM intg_conns WHERE kind = 'notion'");
    app.sql.exec("DELETE FROM intg_ext WHERE src = 'notion'");
    app.sql.exec("DELETE FROM intg_nbal");
    app.audit(OWNER, "intg.notion.disconnect", { area: "money", detail: "노션 가계부 연결 끊음 · 저장한 토큰 지움 · 가져온 장부는 남김" });
  });
}

/** 다른 화면(일정 보기 등)에서 불러 뒤에서 가져오기: 공휴일 하루 한 번, 구글 15분마다. 합칠 때 GET /api/events 에서 부르면 된다 */
/** 일정 화면(GET /api/events)에 붙일 공휴일 (꺼져 있으면 빈 목록) */
export function holidayList(app, from, to) { try { return holidayOn(app) ? holidaysIn(app, from, to) : []; } catch { return []; } }
export function maybeSync(app) {
  const jobs = [];
  if (holidayDue(app)) jobs.push(syncHolidays(app));
  const g = connRow(app, "gcal"); if (g) { const st = jparse(g.status, {}); if (!st.at || Date.now() - st.at > GCAL_EVERY) jobs.push(syncGcal(app)); }
  const p = Promise.allSettled(jobs);
  try { app.ctx.waitUntil?.(p); } catch {}
  return p;
}

// ---------- 길 ----------
function range(q, c, maxDays = 400) {
  const t = kstDay(Date.now()), from = validDay(q.get("from")) || monthStart(t), to = validDay(q.get("to")) || monthEnd(from);
  if (to < from || to > addDays(from, maxDays)) throw new c.HttpError(400, `from~to 는 ${maxDays}일 안에서요`);
  return { from, to };
}
export async function route(app, c) {
  const { p, M, b, q, json, HttpError } = c;
  let m;
  // #28 일정 종류
  if (p === "/api/events/category" && M === "GET") return json({ rules: catRules(app), cats: EVENT_CATS });
  if (p === "/api/events/category" && (M === "POST" || M === "PUT")) return json(setTitleCat(app, OWNER, b.title, b.category, c));
  if ((m = p.match(/^\/api\/events-category\/(\d+)$/)) && (M === "PUT" || M === "POST")) return json({ event: setOneCat(app, m[1], b.category, c) });
  // #30 공휴일
  if (p === "/api/holidays" && M === "GET") {
    const { from, to } = range(q, c);
    if (holidayDue(app)) await syncHolidays(app);
    return json({ from, to, ...holidayView(app), holidays: holidayOn(app) ? holidaysIn(app, from, to) : [] });
  }
  if (p === "/api/holidays" && M === "PUT") {
    if (typeof b.on !== "boolean") throw new HttpError(400, "on 은 true · false 예요");
    app.meta("intg_holiday_on", b.on ? "1" : "0");
    app.audit(OWNER, b.on ? "intg.holiday.on" : "intg.holiday.off", { area: "schedule", detail: `한국 공휴일 ${b.on ? "켬" : "끔"}` });
    if (b.on && holidayDue(app)) await syncHolidays(app);
    return json(holidayView(app));
  }
  if (p === "/api/holidays/sync" && M === "POST") { if (!holidayOn(app)) throw new HttpError(409, "공휴일이 꺼져 있어요"); return json({ sync: await syncHolidays(app), ...holidayView(app) }); }
  // 연결 화면: 전체 상태
  if (p === "/api/intg" && M === "GET") return json({ keyReady: !!app.env.ATRIUM_KEY_SECRET && String(app.env.ATRIUM_KEY_SECRET).length >= 16, gcal: gcalView(app), notion: notionView(app), holidays: holidayView(app), rules: catRules(app).length });
  // #29 구글 캘린더
  if (p === "/api/intg/gcal" && M === "GET") return json(gcalView(app));
  if (p === "/api/intg/gcal" && (M === "POST" || M === "PUT")) return json(await connectGcal(app, b, c), 201);
  if (p === "/api/intg/gcal" && M === "DELETE") { const removed = disconnectGcal(app, q.get("events") === "remove" || b.removeEvents === true); return json({ removed, gcal: gcalView(app) }); }
  if (p === "/api/intg/gcal/sync" && M === "POST") { if (!connRow(app, "gcal")) throw new HttpError(409, "구글 캘린더가 연결돼 있지 않아요"); const sync = await syncGcal(app); return json({ sync, gcal: gcalView(app) }, sync.ok ? 200 : 502); }
  // #32 노션 가계부
  if (p === "/api/intg/notion" && M === "GET") return json(notionView(app));
  if (p === "/api/intg/notion" && (M === "POST" || M === "PUT")) return json(await connectNotion(app, b, c), 201);
  if (p === "/api/intg/notion" && M === "DELETE") { disconnectNotion(app); return json({ notion: notionView(app) }); }
  if (p === "/api/intg/notion/sync" && M === "POST") { if (!connRow(app, "notion")) throw new HttpError(409, "노션이 연결돼 있지 않아요"); const sync = await syncNotion(app); return json({ sync, notion: notionView(app) }, sync.ok ? 200 : 502); }
  return null;
}

// 에이전트: 공휴일 보기(일정 보기 권한) · 아직 아무도 안 정한 일정 이름의 종류 정하기(일정 수정 권한). 연결·비밀값 API 는 없음
export async function agentRoute(app, c) {
  const { p, M, q, src, json, agent } = c;
  if (p === "/api/agent/holidays" && M === "GET") {
    app.guard(agent, "schedule", "read", "공휴일 보기");
    const { from, to } = range(q, c);
    if (holidayDue(app)) await syncHolidays(app);
    return json({ from, to, holidays: holidayOn(app) ? holidaysIn(app, from, to) : [] });
  }
  if (p === "/api/agent/events/category" && M === "POST") {
    app.guard(agent, "schedule", "write", `일정 종류 정하기: ${oneLine(src.title, 40)}`);
    return json(setTitleCat(app, { type: "agent", id: agent.id, name: agent.name }, src.title, src.category, c));
  }
  return null;
}
