// 한국 시간 날짜 도우미 + 한국어 날짜·시간 읽기 + 같은 일정 판정.
// chattttt/worker.js 에서 가져온 로직(동작 같음). 서버에서만 읽고, 화면은 표시만 한다.

export const WEEKDAY = ["일", "월", "화", "수", "목", "금", "토"];
export const pad2 = (n) => String(n).padStart(2, "0");
export const ymd = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
export function kst(ms) { const k = new Date(ms + 9 * 3600e3); return { y: k.getUTCFullYear(), m: k.getUTCMonth() + 1, d: k.getUTCDate(), h: k.getUTCHours(), mi: k.getUTCMinutes(), dow: k.getUTCDay() }; }
export const kstDay = (ms) => { const t = kst(ms); return ymd(t.y, t.m, t.d); };
export const kstTime = (ms) => { const t = kst(ms); return `${pad2(t.h)}:${pad2(t.mi)}`; };
export const dayMs = (day, time) => { const [y, m, d] = day.split("-").map(Number); const [h, mi] = (time || "00:00").split(":").map(Number); return Date.UTC(y, m - 1, d, h, mi) - 9 * 3600e3; };
export const addDays = (day, n) => { const [y, m, d] = day.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
export const dowOf = (day) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
export function validDay(s) { const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s ?? "").trim()); if (!m) return null; const d = ymd(+m[1], +m[2], +m[3]); return addDays(d, 0) === d ? d : null; }
export function validTime(s) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim()); return m && +m[1] < 24 && +m[2] < 60 ? `${pad2(+m[1])}:${m[2]}` : null; }
export const whenText = (e) => { const [, m, d] = e.day.split("-").map(Number); return `${m}/${d}(${WEEKDAY[dowOf(e.day)]})${e.time ? " " + e.time : ""}${e.endTime ? "~" + e.endTime : ""}`; };
export const monthStart = (day) => day.slice(0, 8) + "01";
export const monthEnd = (day) => { const [y, m] = day.split("-").map(Number); return addDays(m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1), -1); };

// ---------- 한국어 날짜·시간 읽기 ----------
export const DATE_FIND = /(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})|(\d{1,2})\s*월\s*(\d{1,2})\s*일|(?<![\d.:/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])|(이번\s*주|다음\s*주|담주)?\s*([월화수목금토일])요일|(오늘|내일|모레|글피)/g;
export const TIME_FIND = /(오전|오후|아침|낮|저녁|밤|새벽)?\s*(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분|\s*(반))?|(?<![\d:])(\d{1,2}):(\d{2})(?!\d)/g;

function inferYear(m, d, nowMs) {
  const t = kst(nowMs), today = ymd(t.y, t.m, t.d);
  let day = ymd(t.y, m, d);
  if (addDays(day, 0) !== day) return null; // 없는 날짜
  if (day < addDays(today, -60)) day = ymd(t.y + 1, m, d);
  return addDays(day, 0) === day ? day : null;
}
export function dateFromMatch(g, nowMs) {
  const t = kst(nowMs), today = ymd(t.y, t.m, t.d);
  if (g[1]) { const d = ymd(+g[1], +g[2], +g[3]); return addDays(d, 0) === d ? d : null; }
  if (g[4]) return +g[4] >= 1 && +g[4] <= 12 ? inferYear(+g[4], +g[5], nowMs) : null;
  if (g[6]) return +g[6] >= 1 && +g[6] <= 12 && +g[7] >= 1 && +g[7] <= 31 ? inferYear(+g[6], +g[7], nowMs) : null;
  if (g[9]) {
    const target = (WEEKDAY.indexOf(g[9]) + 6) % 7, now = (t.dow + 6) % 7; // 월요일 = 0
    const pre = (g[8] || "").replace(/\s/g, "");
    if (pre === "다음주" || pre === "담주") return addDays(today, 7 - now + target);
    if (pre === "이번주") return addDays(today, target - now);
    return addDays(today, (target - now + 7) % 7);
  }
  if (g[10]) return addDays(today, { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[g[10]]);
  return null;
}
export function timeFromMatch(g) {
  if (g[5] != null) { const h = +g[5], mi = +g[6]; return h < 24 && mi < 60 ? `${pad2(h)}:${pad2(mi)}` : null; }
  let h = +g[2]; const mi = g[4] ? 30 : +(g[3] || 0), mk = g[1] || "";
  if (h > 24 || mi > 59) return null;
  if (/오후|저녁|밤/.test(mk) && h < 12) h += 12;
  else if (mk === "낮" && h < 7) h += 12;
  else if (/오전|아침|새벽/.test(mk) && h === 12) h = 0;
  else if (!mk && h >= 1 && h <= 6) h += 12; // "3시 회의" 는 보통 오후
  return `${pad2(h % 24)}:${pad2(mi)}`;
}
export function cleanEventTitle(s) {
  const t = String(s)
    .replace(DATE_FIND, " ").replace(TIME_FIND, " ")
    .replace(/\(\s*[월화수목금토일]\s*\)/g, " ").replace(/이번\s*주|다음\s*주|담주/g, " ")
    .replace(/[~～–]\s*|\s부터|까지/g, " ")
    .replace(/^[\s\p{Extended_Pictographic}️•·*>\-]+/u, "")
    .replace(/^\[?\s*(새\s*)?일정(\s*공유)?\s*\]?\s*[:：]?\s*/, "")
    .replace(/\(\s*\)/g, " ").replace(/\s+/g, " ")
    .replace(/^[\s:：,·\-—–~)]+|[\s:：,·\-—–~(]+$/g, "")
    .replace(/\s*(?:이|가)?\s*(?:있어요|있습니다|입니다|이에요|예요|잡혔어요|잡혔습니다|예정이에요|예정입니다|예정|있음|이요)[.!~\s]*$/, "")
    .replace(/[\s:：,·\-—–~(]+$/g, "").trim();
  return t.slice(0, 80);
}
/** 글에서 일정 뽑기: [{title, day, time, endTime}] (물음표로 끝나는 줄은 질문이라 건너뜀) */
export function extractEvents(text, nowMs = Date.now()) {
  const out = [];
  for (const raw of String(text ?? "").split(/\n+/)) {
    const line = raw.trim(); if (!line || /[?？]\s*$/.test(line)) continue;
    const ms = [...line.matchAll(DATE_FIND)].filter(g => dateFromMatch(g, nowMs));
    if (!ms.length) continue;
    let label = "";
    if (ms.length > 1) label = cleanEventTitle(line.slice(0, ms[0].index));
    for (let i = 0; i < ms.length; i++) {
      const seg = line.slice(i === 0 && ms.length > 1 ? ms[0].index : (i === 0 ? 0 : ms[i].index), i + 1 < ms.length ? ms[i + 1].index : line.length);
      const day = dateFromMatch(ms[i], nowMs); if (!day) continue;
      const times = [...seg.matchAll(TIME_FIND)];
      const time = times.length ? timeFromMatch(times[0]) : null;
      let endTime = null;
      if (times.length > 1 && /[~～\-–]|부터/.test(seg.slice(times[0].index + times[0][0].length, times[1].index))) endTime = timeFromMatch(times[1]);
      let title = cleanEventTitle(i === 0 && ms.length === 1 ? line : seg);
      if (label && title && !title.includes(label)) title = `${label}: ${title}`;
      if (!title) title = label;
      if (!title || title.length < 2) continue;
      out.push({ title, day, time, endTime });
    }
  }
  return out.slice(0, 10);
}

// ---------- 같은 일정인지 (말투가 달라도) ----------
const schedNorm = (t) => String(t ?? "").normalize("NFKC").toLowerCase().replace(/@[\p{L}\p{N}_\-]+/gu, "").replace(/[^\p{L}\p{N}]/gu, "");
export function dice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = new Map(); for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); A.set(g, (A.get(g) || 0) + 1); }
  let inter = 0; const B = new Map(); for (let i = 0; i < b.length - 1; i++) { const g = b.slice(i, i + 2); B.set(g, (B.get(g) || 0) + 1); }
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  return (2 * inter) / (a.length + b.length - 2);
}
// 날짜·시간 말을 뺀 "내용"만 ("2시 회의" ≠ "2시 병원")
const schedWhat = (t) => schedNorm(String(t ?? "").normalize("NFKC")
  .replace(/\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\s*\/\s*\d{1,2}|\d{1,2}\s*시(?!간)(?:\s*\d{1,2}\s*분|\s*반)?|\d{1,2}:\d{2}/g, " ")
  .replace(/오늘|내일|모레|글피|이번\s*주|다음\s*주|오전|오후|아침|낮|저녁|밤|새벽|[월화수목금토일]요일/g, " "));
/** 같은 날, 둘 다 시간이 있으면 같은 시간, 내용이 겹치면 같은 일정 */
export function sameEvent(a, b) {
  if (a.day !== b.day) return false;
  if (a.time && b.time && a.time !== b.time) return false;
  const wa = schedWhat(a.title), wb = schedWhat(b.title);
  if (!wa || !wb) return !wa && !wb && !!a.time && a.time === b.time;
  return wa.includes(wb) || wb.includes(wa) || dice(wa, wb) >= 0.35;
}

// ---------- 일정 종류 짐작 ----------
export const EVENT_CATS = { academy: "학원", school: "학교·시험", meet: "약속", health: "병원", work: "일", etc: "기타" };
const EVENT_CAT_WORDS = [ // 위에서부터 먼저 맞는 것
  ["academy", /학원|과외|레슨|학습지|인강|교습|강습|피아노|태권도|수영|미술|코딩|lesson|tutor|academy/i],
  ["school", /학교|시험|고사|모의|수행|과제|숙제|제출|개학|방학|졸업|입학|등교|보충|수능|중간|기말|퀴즈|exam|homework|school/i],
  ["work", /회의|미팅|업무|출장|보고|마감|발표|면접|meeting/i],
  ["academy", /수업|강의|클래스|class/i],
  ["health", /병원|치과|안과|피부과|정형외과|이비인후과|한의원|진료|검진|접종|약국|hospital|dentist|doctor/i],
  ["meet", /약속|모임|만남|만나|생일|파티|여행|영화|데이트|회식|점심|저녁|카페|친구|party|birthday|meet/i],
];
export function guessEventCat(title, location = "") {
  const s = `${title || ""} ${location || ""}`;
  for (const [c, re] of EVENT_CAT_WORDS) if (re.test(s)) return c;
  return "etc";
}
