// 기존 허브 기능 이어받기 시험 — 영역: integrations (#28 일정 종류 · #29 구글 캘린더 · #30 공휴일 · #32 노션 가계부 · #45 연결 화면 API)
// 바깥 서비스는 모두 로컬 가짜 서버(127.0.0.1)로 바꾼다. test/server.mjs 는 --var 를 더 받지 못해서 여기서 wrangler dev 를 직접 띄운다.
import http from "node:http";
import net from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { client, agentClient, spawnWrangler, killTree } from "./server.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const consent = { terms: true, privacy: true, age14: true };

// ---------- 날짜 (한국 시간) ----------
const DAY = 86400000;
const kday = (plus) => new Date(Date.now() + 9 * 3600000 + plus * DAY).toISOString().slice(0, 10);
const compact = (d) => d.replace(/-/g, "");
const utcAt = (d, kstHour) => { const t = Date.parse(d + "T00:00:00Z") + (kstHour - 9) * 3600000; return new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z"); };
const D1 = kday(3), D2 = kday(5), D3 = kday(8), D4 = kday(12);

// ---------- 가짜 바깥 서버 ----------
const hits = [];
let gcalIcsTitle = "수학 학원";
const vcal = (evs) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...evs.flatMap(e => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
const holidayIcs = () => vcal([
  [`UID:h1@test`, `DTSTART;VALUE=DATE:${compact(D1)}`, `DTEND;VALUE=DATE:${compact(kday(4))}`, "SUMMARY:시험절", "DESCRIPTION:공휴일"],
  [`UID:h2@test`, `DTSTART;VALUE=DATE:${compact(D3)}`, `DTEND;VALUE=DATE:${compact(kday(10))}`, "SUMMARY:긴연휴", "DESCRIPTION:공휴일"],
  [`UID:h3@test`, `DTSTART;VALUE=DATE:${compact(D2)}`, `DTEND;VALUE=DATE:${compact(kday(6))}`, "SUMMARY:어떤 기념일", "DESCRIPTION:기념일"],
]);
const gcalIcs = () => vcal([
  ["UID:g1@test", `DTSTART:${utcAt(D1, 10)}`, `DTEND:${utcAt(D1, 11)}`, `SUMMARY:${gcalIcsTitle}`, "LOCATION:대치동"],
  ["UID:g2@test", `DTSTART;VALUE=DATE:${compact(D2)}`, `DTEND;VALUE=DATE:${compact(kday(6))}`, "SUMMARY:가족 여행"],
  ["UID:g3@test", `DTSTART:${utcAt(D2, 15)}`, "SUMMARY:치과"], // 주인이 미리 넣은 일정과 같음 → 넣지 않음
  ["UID:g4@test", `DTSTART:${utcAt(D3, 9)}`, "SUMMARY:<script>x</script>"],
]);
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = { type: "service_account", client_email: "atrium-test@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }), private_key_id: "kid-123456" };
const DB = "0123456789abcdef0123456789abcdef";
const NTOKEN = "ntn_" + "A1b2C3d4E5f6G7h8I9j0K1l2";
const nprops = { "내용": { name: "내용", type: "title" }, "날짜": { name: "날짜", type: "date" }, "금액": { name: "금액", type: "number" }, "구분": { name: "구분", type: "select" }, "카테고리": { name: "카테고리", type: "select" } };
const npage = (id, title, day, amt, kind, cat) => ({ id, properties: { "내용": { type: "title", title: [{ plain_text: title }] }, "날짜": { type: "date", date: { start: day } }, "금액": { type: "number", number: amt }, "구분": { type: "select", select: kind ? { name: kind } : null }, "카테고리": { type: "select", select: cat ? { name: cat } : null } } });
const BDB = "fedcba9876543210fedcba9876543210"; let balOn = false, nSeq = 0; const nWritten = [];
let notionPages = [
  npage("11111111-1111-1111-1111-111111111111", "점심", D1, 12000, "지출", "식비"),
  npage("22222222-2222-2222-2222-222222222222", "용돈", D1, 50000, "수입", null),
  npage("33333333-3333-3333-3333-333333333333", "카드로 옮김", D2, 30000, "이체", null),
];

const gWritten = []; let gSeq = 0; // 가짜 구글: Atrium 이 쓴 일정
const fake = http.createServer((req, res) => {
  let body = ""; req.on("data", c => body += c).on("end", () => {
    const u = new URL(req.url, "http://x"); hits.push({ m: req.method, p: u.pathname, auth: req.headers.authorization || "", body });
    const send = (code, data, type = "application/json") => { res.writeHead(code, { "content-type": type }); res.end(typeof data === "string" ? data : JSON.stringify(data)); };
    if (u.pathname === "/holiday.ics") return send(200, holidayIcs(), "text/calendar");
    if (u.pathname === "/gcal.ics") return send(200, gcalIcs(), "text/calendar");
    if (u.pathname === "/notacal.ics") return send(200, "hello");
    if (u.pathname === "/token" && req.method === "POST") return /assertion=[\w-]+\.[\w-]+\.[\w-]+/.test(body) ? send(200, { access_token: "gtok", expires_in: 3600 }) : send(400, { error: "bad" });
    if (u.pathname.startsWith("/gapi/calendars/")) {
      if (req.headers.authorization !== "Bearer gtok") return send(401, { error: { message: "no" } });
      if (!u.pathname.includes(encodeURIComponent("me@gmail.com"))) return send(404, { error: { message: "Not Found" } });
      const wid = (u.pathname.match(/\/events\/([^/]+)$/) || [])[1];
      if (req.method === "POST") { const ev = { ...JSON.parse(body), id: "w" + (++gSeq), status: "confirmed" }; gWritten.push(ev); return send(200, ev); }
      if (req.method === "PATCH") { const ev = gWritten.find(x => x.id === wid); if (!ev) return send(404, { error: { message: "Not Found" } }); Object.assign(ev, JSON.parse(body)); return send(200, ev); }
      if (req.method === "DELETE") { const i = gWritten.findIndex(x => x.id === wid); if (i < 0) return send(410, { error: { message: "Gone" } }); gWritten.splice(i, 1); res.writeHead(204); return res.end(); }
      return send(200, { items: [ ...gWritten,
        { id: "sa1", status: "confirmed", summary: "병원 예약", start: { dateTime: `${D4}T14:00:00+09:00` }, end: { dateTime: `${D4}T15:00:00+09:00` } },
        { id: "sa2", status: "cancelled", summary: "취소됨", start: { date: D4 } },
      ] });
    }
    if (u.pathname.startsWith("/notion/")) {
      if (req.headers.authorization !== "Bearer " + NTOKEN) return send(401, { message: "unauthorized" });
      const p = u.pathname.slice("/notion".length);
      if (p === "/search" && req.method === "POST") return send(200, { results: [{ object: "database", id: DB, title: [{ plain_text: "가계부" }] }, ...(balOn && /잔액/.test(body) ? [{ object: "database", id: BDB, title: [{ plain_text: "계좌 잔액" }] }] : [])] });
      if (p === `/databases/${BDB}` && req.method === "GET") return send(200, { id: BDB, title: [{ plain_text: "계좌 잔액" }], properties: { "계좌": { name: "계좌", type: "title" }, "현재 잔액": { name: "현재 잔액", type: "number" } } });
      if (p === `/databases/${BDB}/query` && req.method === "POST") return send(200, { results: [{ id: "b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1", last_edited_time: "2026-12-01T00:00:00.000Z", properties: { "계좌": { title: [{ plain_text: "생활비 통장" }] }, "현재 잔액": { number: 321000 } } }], has_more: false });
      if (p === "/pages" && req.method === "POST") { const j = JSON.parse(body); const id = `9${String(++nSeq).padStart(31, "0")}`; nWritten.push({ id, ...j }); return send(200, { id }); }
      if (p === `/databases/${DB}` && req.method === "GET") return send(200, { id: DB, title: [{ plain_text: "가계부" }], properties: nprops });
      if (p === `/databases/${DB}/query` && req.method === "POST") return send(200, { results: notionPages, has_more: false });
      return send(404, { message: "not found" });
    }
    send(404, { error: "no" });
  });
});
await new Promise(r => fake.listen(0, "127.0.0.1", r));
const F = `http://127.0.0.1:${fake.address().port}`;

// ---------- 시험 서버 (바꾸기 값을 --var 로) ----------
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
async function start(vars) {
  const port = await freePort(), store = mkdtempSync(join(tmpdir(), "atrium-intg-"));
  const args = ["dev", "--port", String(port), "--ip", "127.0.0.1", "--local", "--persist-to", store];
  for (const [k, v] of Object.entries({ TRIAL_AGENTS: "0", ...vars })) args.push("--var", `${k}:${v}`);
  const proc = spawnWrangler(args);
  process.on("exit", () => killTree(proc.pid, "SIGKILL"));
  let log = "";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("서버가 90초 안에 안 떴어요\n" + log)), 90000);
    const on = (b) => { log += b; if (/Ready on/.test(log)) { clearTimeout(t); resolve(); } };
    proc.stdout.on("data", on); proc.stderr.on("data", on);
    proc.on("exit", (c) => { clearTimeout(t); reject(new Error(`서버가 꺼졌어요(${c})\n${log}`)); });
  });
  return { url: `http://localhost:${port}`, log: () => log,
    stop: () => new Promise((res) => { proc.once("exit", () => { try { rmSync(store, { recursive: true, force: true }); } catch {} res(); }); killTree(proc.pid); setTimeout(res, 5000); }) };
}
async function owner(url, login) {
  const A = client(url);
  const r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login, password: "correct-horse-9", consent } });
  if (r.status !== 200) throw new Error("가입 실패 " + JSON.stringify(r.data));
  return A;
}

const SECRET_KEY = "test-only-key-0123456789abcdef";
let srv = null, srv2 = null;
try {
  srv = await start({ HOOK_ALLOW_LOCAL: "1", ATRIUM_KEY_SECRET: SECRET_KEY, HOLIDAY_ICS: `${F}/holiday.ics`, NOTION_API_BASE: `${F}/notion`, GCAL_API_BASE: `${F}/gapi`, GCAL_TOKEN_URL: `${F}/token` });
  const A = await owner(srv.url, "owner1");

  // ---------- #45 연결 상태 ----------
  let r = await A.call("/api/intg");
  check("연결 상태: 키 준비됨 · 구글·노션 연결 안 됨 · 공휴일 기본 켜짐", r.status === 200 && r.data.keyReady === true && r.data.gcal.connected === false && r.data.notion.connected === false && r.data.holidays.on === true, r.data);
  check("로그인 안 하면 연결 상태 401", (await client(srv.url).call("/api/intg")).status === 401);

  // ---------- #30 공휴일 ----------
  r = await A.call(`/api/holidays?from=${kday(0)}&to=${kday(30)}`);
  const hdays = (r.data.holidays || []).map(h => `${h.day} ${h.name}`);
  check("공휴일: 처음 볼 때 받아서 캐시 (여러 날 연휴는 날마다)", r.status === 200 && r.data.ok === true && hdays.includes(`${D1} 시험절`) && hdays.includes(`${D3} 긴연휴`) && hdays.includes(`${kday(9)} 긴연휴`) && !hdays.includes(`${kday(10)} 긴연휴`), r.data);
  check("공휴일: 쉬는 날 아닌 기념일은 뺌", !hdays.some(h => h.includes("기념일")), hdays);
  const hcount = hits.filter(h => h.p === "/holiday.ics").length;
  await A.call(`/api/holidays?from=${kday(0)}&to=${kday(30)}`);
  check("공휴일: 하루 안에는 다시 받지 않음", hits.filter(h => h.p === "/holiday.ics").length === hcount && hcount === 1, hcount);
  check("공휴일: 기간이 너무 길면 400", (await A.call(`/api/holidays?from=${kday(0)}&to=${kday(800)}`)).status === 400);
  r = await A.call("/api/holidays", { method: "PUT", body: { on: false } });
  check("공휴일 끄기", r.status === 200 && r.data.on === false);
  r = await A.call(`/api/holidays?from=${kday(0)}&to=${kday(30)}`);
  check("꺼지면 공휴일 목록 비어 있음", r.status === 200 && r.data.holidays.length === 0, r.data);
  check("꺼진 채로 다시 받기는 409", (await A.call("/api/holidays/sync", { method: "POST" })).status === 409);
  r = await A.call("/api/holidays", { method: "PUT", body: { on: true } });
  check("공휴일 다시 켜기", r.status === 200 && r.data.on === true);
  r = await A.call("/api/holidays/sync", { method: "POST" });
  check("공휴일 지금 다시 받기", r.status === 200 && r.data.sync.ok === true && r.data.count === 3, r.data);
  check("공휴일 on 값 검사", (await A.call("/api/holidays", { method: "PUT", body: { on: "yes" } })).status === 400);

  // ---------- #28 일정 종류 ----------
  r = await A.call("/api/events", { method: "POST", body: { title: "필라테스", day: D1, time: "19:00" } });
  const pilates = r.data.event;
  await A.call("/api/events", { method: "POST", body: { title: "필라테스", day: D2, time: "19:00" } });
  r = await A.call("/api/events/category", { method: "POST", body: { title: " 필라테스 ", category: "health" } });
  check("제목 규칙 저장 → 같은 이름 일정 모두 바뀜", r.status === 200 && r.data.category === "health" && r.data.updated === 2, r.data);
  r = await A.call("/api/events/category");
  check("규칙 목록에 보임", r.status === 200 && r.data.rules.length === 1 && r.data.rules[0].title === "필라테스" && r.data.rules[0].categoryName === "병원" && r.data.cats.health, r.data);
  r = await A.call("/api/events", { method: "POST", body: { title: "필라테스", day: D3, time: "19:00" } });
  check("잘못된 종류는 400", (await A.call("/api/events/category", { method: "POST", body: { title: "필라테스", category: "nope" } })).status === 400);
  check("제목 없으면 400", (await A.call("/api/events/category", { method: "POST", body: { title: "  ", category: "work" } })).status === 400);
  r = await A.call(`/api/events-category/${pilates.id}`, { method: "PUT", body: { category: "work" } });
  check("일정 하나만 종류 바꾸기", r.status === 200 && r.data.event.id === pilates.id && r.data.event.category === "work", r.data);
  r = await A.call(`/api/events-category/${pilates.id}`, { method: "PUT", body: { category: "auto" } });
  check("일정 하나 자동으로 돌리면 제목 규칙을 따름", r.status === 200 && r.data.event.category === "health", r.data);
  check("없는 일정은 404", (await A.call("/api/events-category/999999", { method: "PUT", body: { category: "work" } })).status === 404);
  r = await A.call("/api/events/category", { method: "POST", body: { title: "필라테스", category: "auto" } });
  check("규칙 지우기(auto)", r.status === 200 && r.data.categoryAuto === true && (await A.call("/api/events/category")).data.rules.length === 0, r.data);

  // ---------- 에이전트 ----------
  r = await A.call("/api/agents/connect", { method: "POST", body: { name: "Cue" } });
  check("연결 화면: 에이전트 연결 코드 + 안내문", r.status === 201 && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(r.data.code) && r.data.instructions.includes("/api/connect"), r.data);
  const cr = await fetch(`${srv.url}/api/connect?code=${r.data.code}`).then(x => x.json());
  const agentId = r.data.agent.id, G = agentClient(srv.url, cr.code);
  r = await G(`/api/agent/holidays?from=${kday(0)}&to=${kday(30)}`);
  check("에이전트: 권한 없으면 공휴일 못 봄", r.status === 403, r);
  await A.call(`/api/agents/${agentId}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: true } });
  r = await G(`/api/agent/holidays?from=${kday(0)}&to=${kday(30)}`);
  check("에이전트: 일정 보기 권한이면 공휴일 봄", r.status === 200 && r.data.holidays.length >= 2, r);
  check("에이전트: 쓰기 권한 없으면 종류 못 정함", (await G("/api/agent/events/category", { method: "POST", body: { title: "요가", category: "health" } })).status === 403);
  await A.call(`/api/agents/${agentId}/grants`, { method: "PUT", body: { area: "schedule", mode: "write", on: true } });
  r = await G("/api/agent/events/category", { method: "POST", body: { title: "요가", category: "health" } });
  check("에이전트: 쓰기 권한이면 새 이름의 종류 정함", r.status === 200 && r.data.category === "health", r);
  await A.call("/api/events/category", { method: "POST", body: { title: "요가", category: "work" } });
  check("에이전트: 주인이 정한 규칙은 못 바꿈", (await G("/api/agent/events/category", { method: "POST", body: { title: "요가", category: "meet" } })).status === 403);
  check("에이전트: 연결(비밀값) API 없음", (await G("/api/agent/intg/gcal")).status === 404 && (await G("/api/intg/gcal")).status === 401);

  // ---------- #29 구글 캘린더 (비공개 iCal) ----------
  await A.call("/api/events", { method: "POST", body: { title: "치과", day: D2, time: "15:00" } });
  check("iCal 아닌 주소는 400", (await A.call("/api/intg/gcal", { method: "POST", body: { url: `${F}/notacal.ics` } })).status === 400);
  check("허용 안 된 호스트는 400", (await A.call("/api/intg/gcal", { method: "POST", body: { url: "https://evil.example.com/basic.ics" } })).status === 400);
  const icsUrl = `${F}/gcal.ics?private=abcd1234secretWXYZ`;
  r = await A.call("/api/intg/gcal", { method: "POST", body: { url: icsUrl } });
  check("구글 캘린더 iCal 연결 → 바로 가져옴 (같은 일정은 빼고)", r.status === 201 && r.data.gcal.connected && r.data.gcal.mode === "ics" && r.data.sync.ok && r.data.sync.added === 3 && r.data.sync.dup === 1, r.data);
  check("연결 응답에 주소 원문 없음", !JSON.stringify(r.data).includes("abcd1234secret"), r.data);
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  const gev = r.data.events.filter(e => e.source === "google");
  const math = gev.find(e => e.title === "수학 학원");
  check("가져온 일정: source=google · 한국 시간 · 이름으로 종류 짐작", gev.length === 3 && math && math.day === D1 && math.time === "10:00" && math.endTime === "11:00" && math.category === "academy", gev);
  check("가져온 종일 일정", gev.some(e => e.title === "가족 여행" && e.day === D2 && !e.time), gev);
  check("같은 일정(주인이 넣은 치과)은 하나만", r.data.events.filter(e => e.title === "치과").length === 1);
  r = await A.call("/api/intg/gcal");
  check("구글 상태(GET): 힌트만, 원문 없음", r.status === 200 && r.data.connected && r.data.count === 4 && !JSON.stringify(r.data).includes("abcd1234secret"), r.data);
  gcalIcsTitle = "영어 학원";
  r = await A.call("/api/intg/gcal/sync", { method: "POST" });
  check("다시 가져오면 바뀐 것만 고침 (새로 안 넣음)", r.status === 200 && r.data.sync.added === 0 && r.data.sync.updated === 1, r.data);
  r = await A.call("/api/intg/gcal", { method: "DELETE" });
  check("연결 끊기(일정은 남김)", r.status === 200 && r.data.gcal.connected === false && r.data.removed === 0, r.data);
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  check("끊어도 가져온 일정은 남음", r.data.events.filter(e => e.source === "google").length === 3);
  check("끊은 뒤 가져오기는 409", (await A.call("/api/intg/gcal/sync", { method: "POST" })).status === 409);

  // ---------- #29 구글 캘린더 (서비스 계정) ----------
  check("서비스 계정 키가 아니면 400", (await A.call("/api/intg/gcal", { method: "POST", body: { mode: "api", key: "{\"type\":\"user\"}", calId: "me@gmail.com" } })).status === 400);
  r = await A.call("/api/intg/gcal", { method: "POST", body: { mode: "api", key: JSON.stringify(SA), calId: "other@gmail.com" } });
  check("공유 안 된 캘린더는 안내와 함께 400", r.status === 400 && /공유/.test(r.data.error || ""), r.data);
  r = await A.call("/api/intg/gcal", { method: "POST", body: { mode: "api", key: JSON.stringify(SA), calId: "me@gmail.com" } });
  check("서비스 계정으로 연결 → 가져옴(취소된 것 빼고)", r.status === 201 && r.data.gcal.mode === "api" && r.data.gcal.account === SA.client_email && r.data.sync.added === 1, r.data);
  check("응답에 개인 키 없음", !JSON.stringify(r.data).includes("PRIVATE KEY") && !JSON.stringify(r.data).includes("kid-123456"));
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  check("서비스 계정 일정: 한국 시간", r.data.events.some(e => e.title === "병원 예약" && e.day === D4 && e.time === "14:00" && e.source === "google"), r.data.events);
  check("읽기만 연결이면 Atrium 일정을 구글에 안 씀", (await A.call("/api/intg/gcal")).data.write === false && !hits.some(h => h.m === "POST" && h.p.startsWith("/gapi/")));
  await A.call("/api/events", { method: "POST", body: { title: "읽기만일 때 일정", day: kday(5), time: "09:00" } });
  check("읽기만: 일정 넣어도 구글 쓰기 없음", !hits.some(h => h.m === "POST" && h.p.startsWith("/gapi/")));
  r = await A.call("/api/intg/gcal?events=remove", { method: "DELETE" });
  check("끊으면서 가져온 일정 지우기 (이번 연결분만)", r.status === 200 && r.data.removed === 1, r.data);

  // ---------- 구글 캘린더 쓰기 (phase1 에서 옮김): write 를 켠 서비스 계정만 ----------
  const tokScope = () => { const t = hits.filter(h => h.p === "/token").at(-1); const a = decodeURIComponent((/assertion=([^&]+)/.exec(t?.body || "") || [])[1] || ""); try { return JSON.parse(Buffer.from(a.split(".")[1], "base64url").toString()).scope; } catch { return ""; } };
  r = await A.call("/api/intg/gcal", { method: "POST", body: { mode: "api", key: JSON.stringify(SA), calId: "me@gmail.com", write: true } });
  check("쓰기 켜고 연결 → calendar.events 범위", r.status === 201 && r.data.gcal.write === true && /calendar\.events$/.test(tokScope()), { d: r.data, s: tokScope() });
  const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise(z => setTimeout(z, 150)); } return null; };
  r = await A.call("/api/events", { method: "POST", body: { title: "정형외과", day: kday(6), time: "15:00", endTime: "16:00", location: "강남" } });
  const evId = r.data.event.id;
  let w = await waitFor(() => gWritten.find(x => x.summary === "정형외과"));
  check("내가 넣은 일정이 구글에도 들어감(한국 시간)", w && w.start.dateTime === `${kday(6)}T15:00:00+09:00` && w.end.dateTime === `${kday(6)}T16:00:00+09:00` && w.location === "강남" && w.extendedProperties.private.atriumId === String(evId), w);
  await A.call(`/api/events/${evId}`, { method: "PATCH", body: { title: "정형외과 진료" } });
  w = await waitFor(() => gWritten.find(x => x.summary === "정형외과 진료"));
  check("고치면 구글도 고침(새로 만들지 않음)", w && gWritten.filter(x => /정형외과/.test(x.summary)).length === 1, gWritten);
  await A.call("/api/events", { method: "POST", body: { title: "종일 행사", day: kday(7) } });
  w = await waitFor(() => gWritten.find(x => x.summary === "종일 행사"));
  check("종일 일정은 date(끝은 다음 날)", w && w.start.date === kday(7) && w.end.date === kday(8), w);
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  check("구글에서 가져온 일정은 다시 구글로 안 씀", !gWritten.some(x => x.summary === "병원 예약"));
  // 구글에서 고치면 Atrium 도 따라감 · 같은 일정이 두 번 생기지 않음
  gWritten.find(x => x.summary === "정형외과 진료").summary = "정형외과 진료(구글에서 고침)";
  r = await A.call("/api/intg/gcal/sync", { method: "POST" });
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  check("구글에서 고친 이름을 따라감 · 두 번 안 생김", r.data.events.filter(e => /정형외과/.test(e.title)).length === 1 && r.data.events.some(e => e.id === evId && e.title === "정형외과 진료(구글에서 고침)"), r.data.events.map(e => e.title));
  // Atrium 에서 지우면 구글에서도 지움
  const allDay = r.data.events.find(e => e.title === "종일 행사");
  await A.call(`/api/events/${allDay.id}`, { method: "DELETE" });
  check("지우면 구글에서도 지움", !!(await waitFor(() => !gWritten.some(x => x.summary === "종일 행사"))));
  // 구글에서 지우면 Atrium 에서도 지움
  gWritten.splice(gWritten.findIndex(x => /정형외과/.test(x.summary)), 1);
  await new Promise(z => setTimeout(z, 20));
  r = await A.call("/api/intg/gcal/sync", { method: "POST" });
  r = await A.call(`/api/events?from=${kday(0)}&to=${kday(30)}`);
  check("구글에서 지운 Atrium 일정은 Atrium 에서도 지움", !r.data.events.some(e => e.id === evId), r.data.events.map(e => e.title));
  check("구글 쓰기 오류 없음", !(await A.call("/api/intg/gcal")).data.pushError);
  r = await A.call("/api/intg/gcal?events=remove", { method: "DELETE" });
  check("쓰기 연결 끊기", r.status === 200 && r.data.gcal.connected === false, r.data);

  // ---------- #32 노션 가계부 ----------
  check("노션 토큰 모양이 아니면 400", (await A.call("/api/intg/notion", { method: "POST", body: { token: "hello" } })).status === 400);
  r = await A.call("/api/intg/notion", { method: "POST", body: { token: "ntn_" + "Z".repeat(24) } });
  check("틀린 토큰은 400 (노션 401)", r.status === 400 && /토큰/.test(r.data.error || ""), r.data);
  r = await A.call("/api/intg/notion", { method: "POST", body: { token: NTOKEN } });
  check("노션 연결(이름 생략 → '가계부' 찾기) → 바로 가져옴", r.status === 201 && r.data.notion.connected && r.data.notion.dbTitle === "가계부" && r.data.sync.ok && r.data.sync.added === 2 && r.data.sync.skipped === 1, r.data);
  check("노션 상태: 토큰 끝 4자리만", r.data.notion.tokenLast4 === NTOKEN.slice(-4) && !JSON.stringify(r.data).includes(NTOKEN), r.data);
  r = await A.call(`/api/txns?from=${kday(0)}&to=${kday(30)}`);
  const nt = (r.data.txns || []).filter(t => t.source === "notion");
  check("가져온 장부: source=notion · 지출/수입 · 카테고리", nt.length === 2 && nt.some(t => t.memo === "점심" && t.kind === "out" && t.amount === 12000 && t.category === "식비") && nt.some(t => t.memo === "용돈" && t.kind === "in" && t.amount === 50000), nt);
  notionPages = [npage("11111111-1111-1111-1111-111111111111", "점심", D1, 13000, "지출", "식비"), ...notionPages.slice(1)];
  r = await A.call("/api/intg/notion/sync", { method: "POST" });
  check("다시 가져오면 중복 없이 바뀐 것만", r.status === 200 && r.data.sync.added === 0 && r.data.sync.updated === 1, r.data);
  const nh = hits.filter(h => h.p.startsWith("/notion/"));
  check("노션에는 읽기 요청만 (search · databases 조회 · query)", nh.every(h => (h.m === "GET" && /^\/notion\/databases\/[0-9a-f]{32}$/.test(h.p)) || (h.m === "POST" && /^\/notion\/(search|databases\/[0-9a-f]{32}\/query)$/.test(h.p))), nh.map(h => h.m + " " + h.p));
  r = await A.call("/api/intg");
  check("연결 상태 한눈에", r.data.notion.connected && r.data.gcal.connected === false && r.data.holidays.on, r.data);
  await A.call("/api/txns", { method: "POST", body: { kind: "out", amount: 4500, memo: "읽기만일 때 커피", day: kday(0) } });
  check("읽기만: 장부 적어도 노션에 안 씀", !hits.some(h => h.m === "POST" && h.p === "/notion/pages") && (await A.call("/api/intg/notion")).data.write === false);
  r = await A.call("/api/intg/notion", { method: "DELETE" });
  check("노션 연결 끊기 (장부는 남김)", r.status === 200 && r.data.notion.connected === false && (await A.call(`/api/txns?from=${kday(0)}&to=${kday(30)}`)).data.txns.filter(t => t.source === "notion").length === 2, r.data);

  // ---------- 노션 쓰기 · 계좌 잔액 (phase1 에서 옮김) ----------
  balOn = true;
  r = await A.call("/api/intg/notion", { method: "POST", body: { token: NTOKEN, write: true } });
  check("쓰기 켜고 연결 · 잔액 DB 찾아 읽음", r.status === 201 && r.data.notion.write === true && r.data.notion.balances?.dbTitle === "계좌 잔액" && r.data.notion.balances.items[0]?.name === "생활비 통장" && r.data.notion.balances.total === 321000, r.data.notion);
  r = await A.call("/api/txns", { method: "POST", body: { kind: "out", amount: 8900, memo: "서점", category: "교육", day: kday(1) } });
  const tid = r.data.txn.id;
  const wf = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise(z => setTimeout(z, 150)); } return null; };
  const np = await wf(() => nWritten.find(x => x.properties?.["내용"]?.title?.[0]?.text?.content === "서점"));
  check("확정한 장부 줄을 노션에 추가(내용·날짜·금액·구분·카테고리)", np && np.parent.database_id === DB && np.properties["금액"].number === 8900 && np.properties["날짜"].date.start === kday(1) && np.properties["구분"].select.name === "지출" && np.properties["카테고리"].select.name === "교육", np);
  const pushed = await wf(async () => (await A.call(`/api/txns?from=${kday(0)}&to=${kday(30)}`)).data.txns.find(t => t.id === tid && t.source === "notion"));
  check("추가한 줄은 노션이 원본(source=notion)", !!pushed);
  r = await A.call("/api/txns", { method: "POST", body: { kind: "out", amount: 1000, memo: "초안", day: kday(1), status: "draft" } });
  check("노션 쓰기 오류 없음", !(await A.call("/api/intg/notion")).data.pushError);
  r = await A.call("/api/intg/notion", { method: "DELETE" });
  check("쓰기 연결 끊기 · 잔액 비움", r.status === 200 && r.data.notion.connected === false, r.data);
  balOn = false;

  // ---------- 계좌 고치기 · 지우기 (phase1 에서 옮김) ----------
  r = await A.call("/api/accounts", { method: "POST", body: { name: "비상금", type: "cash", opening: 1000 } });
  const accId = r.data.id;
  r = await A.call(`/api/accounts/${accId}`, { method: "PATCH", body: { name: "비상금 봉투", opening: "2,000" } });
  check("계좌 고치기", r.status === 200 && r.data.accounts.some(a => a.id === accId && a.name === "비상금 봉투" && a.opening === 2000), r.data);
  check("계좌 이름에 번호는 안 됨", (await A.call(`/api/accounts/${accId}`, { method: "PATCH", body: { name: "국민 123456789" } })).status === 400);
  const busyAcc = (await A.call("/api/money")).data.accounts.find(a => a.id !== accId);
  check("내역 있는 계좌는 못 지움", (await A.call(`/api/accounts/${busyAcc.id}`, { method: "DELETE" })).status === 409);
  r = await A.call(`/api/accounts/${accId}`, { method: "DELETE" });
  check("내역 없는 계좌 지우기", r.status === 200 && !r.data.accounts.some(a => a.id === accId), r.data);

  // ---------- 기록 ----------
  r = await A.call("/api/audit?limit=200");
  const logs = JSON.stringify(r.data);
  check("연결·끊기가 기록에 남고 비밀값은 없음", /intg\.gcal\.connect|구글 캘린더 연결/.test(logs) && /노션 가계부 연결/.test(logs) && !logs.includes(NTOKEN) && !logs.includes("abcd1234secret"), r.status);

  // ---------- 암호화 키가 없으면 꺼짐 ----------
  srv2 = await start({ HOOK_ALLOW_LOCAL: "1", HOLIDAY_ICS: `${F}/holiday.ics`, NOTION_API_BASE: `${F}/notion` });
  const B = await owner(srv2.url, "nokey");
  r = await B.call("/api/intg");
  check("키 없는 서버: keyReady=false", r.status === 200 && r.data.keyReady === false, r.data);
  r = await B.call("/api/intg/notion", { method: "POST", body: { token: NTOKEN } });
  check("키 없으면 연결 저장 거절(503)", r.status === 503, r);
} catch (e) {
  fail++; console.log("✗ 예외", e && e.stack || e);
} finally {
  await srv?.stop(); await srv2?.stop(); fake.close();
}
console.log(`\nintegrations: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
