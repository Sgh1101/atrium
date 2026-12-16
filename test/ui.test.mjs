// 화면 시험 (Playwright): 휴대폰·넓은 화면에서 실제로 눌러 보고, 접근성(axe) · CSP 위반 · 오류 상태 · 화면 그림을 확인한다.
//   node test/ui.test.mjs   → screenshots/*.png
// Playwright 가 없으면: npm i -D playwright && npx playwright install chromium
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { startServer, agentClient } from "./server.mjs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("Playwright 가 없어서 화면 시험을 건너뛰어요: npm i -D playwright && npx playwright install chromium"); process.exit(0); }
const axeSrc = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const srv = await startServer();
mkdirSync("screenshots", { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + String(extra).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch();
const problems = [];
const watch = (page, tag) => {
  page.on("pageerror", e => problems.push(`${tag} pageerror: ${e.message}`));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) problems.push(`${tag} console: ${m.text()}`); });
};
async function axe(page, name) {
  // 색이 바뀌는 중(탭 전환 등)에 대비를 재면 가끔 실패 → 끝나는 애니메이션은 끝날 때까지(최대 1초) 기다린다
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 1000))]));
  await page.evaluate(axeSrc);
  const r = await page.evaluate(async () => (await window.axe.run(document, { resultTypes: ["violations"] })).violations.filter(v => ["serious", "critical"].includes(v.impact)).map(v => `${v.id}(${v.nodes.length}): ${v.nodes[0]?.target} — ${String(v.nodes[0]?.failureSummary || "").replace(/\s+/g, " ").slice(0, 220)}`));
  check(`접근성(axe, 심각·치명 없음): ${name}`, r.length === 0, r.join(" | "));
}
const shot = (page, name) => page.screenshot({ path: `screenshots/${name}.png`, fullPage: true });
// 배지 확인용 그림은 저장소 밖에도 (SHOTS_DIR 이 있으면)
const SHOTS = process.env.SHOTS_DIR || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const keepShot = async (page, name) => { await page.evaluate(() => { for (const t of document.querySelectorAll(".toast")) t.remove(); window.scrollTo(0, 0); }); await shot(page, name); if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };
const badgeOf = (page, sel) => page.$eval(sel, el => ({ level: el.dataset.permLevel, text: el.textContent.trim(), title: el.title, icon: !!el.querySelector("svg") })).catch(() => null);
async function passkeyDevice(ctx, page) { // 가상 인증기 (지문·얼굴 대신)
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
}
const go = async (page, hash, sel) => { await page.goto(`${srv.url}/${hash}`); await page.waitForSelector(sel); };
/* [클로드1] 휴대폰 아래 탭: 고른 칸 글자 대비 (점검 #44-1 — 배경만 바뀌고 글자색이 남는 회귀 막기). 고른 칸 배경 = --desk-sel 을 --surface 위에 얹은 색 */
const tabContrast = (page) => page.evaluate(() => {
  const a = document.querySelector(".nav a[aria-current=page]"); if (!a) return 0;
  const rs = getComputedStyle(document.documentElement), v = (n) => rs.getPropertyValue(n).trim();
  const rgb = (s) => { if (s.startsWith("#")) { const h = s.slice(1), x = h.length === 3 ? [...h].map(c => c + c) : [h.slice(0, 2), h.slice(2, 4), h.slice(4, 6)]; return [...x.map(c => parseInt(c, 16)), 1]; } const m = s.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], m[3] ?? 1]; };
  const s = rgb(v("--surface")), e = rgb(v("--desk-sel")), bg = [0, 1, 2].map(i => e[i] * e[3] + s[i] * (1 - e[3]));
  const L = (c) => c.slice(0, 3).reduce((t, x, i) => { x /= 255; x = x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; return t + [0.2126, 0.7152, 0.0722][i] * x; }, 0);
  const f = L(rgb(getComputedStyle(a).color)), b = L(bg); return (Math.max(f, b) + 0.05) / (Math.min(f, b) + 0.05);
});

try {
  // ---------- 휴대폰 (밝게) · 패스키 가입 ----------
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "light", locale: "ko-KR", timezoneId: "Asia/Seoul", acceptDownloads: true });
  const page = await ctx.newPage(); watch(page, "phone");
  await passkeyDevice(ctx, page);
  await page.goto(srv.url);
  await page.waitForSelector("#lock:not([hidden])");
  check("처음: 로그인 화면(패스키 버튼 + 아이디)", await page.isVisible("#pklogin") && await page.isVisible("#li-login"));
  await axe(page, "로그인");
  { await page.focus(".skip"); await page.keyboard.press("Enter"); /* [클로드1] 점검 #50 */
    check("로그인 화면: '본문으로 건너뛰기'가 보이는 로그인 영역으로 감", (await page.getAttribute(".skip", "href")) === "#lock" && await page.evaluate(() => document.activeElement?.id === "lock")); }
  await page.click("#tab-signup");
  check("가입: 패스키가 기본(비밀번호 칸 숨김)", await page.isHidden("#su-pwbox") && (await page.getAttribute('#su-method [data-m="passkey"]', "aria-checked")) === "true");
  await page.fill("#su-name", "주인"); await page.click("#signupbtn");
  check("동의 없이 가입하면 안내", /필수/.test(await page.textContent("#signuperr")));
  await shot(page, "phone-0-signup"); await axe(page, "가입");
  await page.check("#c-all");
  check("모두 동의 → 필수 3개 체크", await page.isChecked("#c-terms") && await page.isChecked("#c-privacy") && await page.isChecked("#c-age"));
  await page.click("#signupbtn");
  await page.waitForSelector("#app:not([hidden]) #main .card");
  check("패스키로 바로 가입 → 홈(보안 알림 카드)", /보안 알림/.test(await page.textContent("#main")));
  check("아래 탭 5개(홈·대화·에이전트·일정·더보기)", (await page.$$eval(".nav a:not(.wideonly)", els => els.filter(e => getComputedStyle(e).display !== "none").map(e => e.dataset.tab).join())) === "home,chat,agents,schedule,more");
  check("위쪽 종 아이콘 → 알림함", await page.isVisible(".top .bellbtn") && (await page.getAttribute(".top .bellbtn", "href")) === "#/inbox");
  await page.click('.nav a[data-tab="more"]'); await page.waitForSelector('#main a[href="#/money"]');
  check("더보기에 돈·알림함", await page.isVisible('#main a[href="#/inbox"]'));
  await page.click('#main a[href="#/money"]'); await page.waitForFunction(() => location.hash === "#/money");
  check("돈 화면에서 더보기 탭이 켜짐", (await page.getAttribute('.nav a[data-tab="more"]', "aria-current")) === "page");
  /* [제미나이 네온] 테마 전환 시 .nav a 의 color·background-color 트랜지션(.16s)이 끝난 뒤 대비 측정 */
  const waitAnim = () => page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime !== Infinity).map(a => a.finished.catch(() => {}))), new Promise(r => setTimeout(r, 1000))]));
  { const lc = await tabContrast(page); await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; }); await waitAnim(); const dc = await tabContrast(page); await page.evaluate(() => { delete document.documentElement.dataset.theme; }); await waitAnim();
    check("휴대폰 아래 탭: 고른 칸 글자 대비 4.5 이상(밝게·어둡게)", lc >= 4.5 && dc >= 4.5, `밝게 ${lc.toFixed(2)} · 어둡게 ${dc.toFixed(2)}`); }
  await page.click('.nav a[data-tab="home"]'); await page.waitForSelector("#main .card.team");
  check("아래 탭 글자가 칸을 넘지 않음(휴대폰)", await page.$$eval(".nav a:not(.wideonly)>span", els => els.every(e => e.scrollWidth <= e.clientWidth + 1)));
  check("가로 스크롤 없음(휴대폰)", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("홈 '대화' 칩은 한 줄(가로 스크롤)", await page.$eval('[aria-labelledby="h-chat"] .chips', el => { const ys = [...el.children].map(c => c.offsetTop); return getComputedStyle(el).flexWrap === "nowrap" && new Set(ys).size === 1; }));
  await shot(page, "phone-1-home"); await axe(page, "홈");
  // 홈 카드 접기 · 빠른 일정 넣기 · 알림 닫기 (12/6)
  check("홈 카드마다 접기 버튼", (await page.$$("#main .dgrid > section.card .foldbtn")).length >= 5);
  await page.click('[aria-labelledby="h-ev"] .foldbtn');
  check("일정 카드 접기 → 내용 숨김 · aria-expanded=false · 이름표 '펼치기'", !(await page.isVisible("#quickev")) && (await page.getAttribute('[aria-labelledby="h-ev"] .foldbtn', "aria-expanded")) === "false" && /다가오는 일정 펼치기$/.test(await page.getAttribute('[aria-labelledby="h-ev"] .foldbtn', "aria-label")));
  await page.reload(); await page.waitForSelector("#main .card.team");
  check("다시 열어도 접힌 채(이 기기에 기억)", await page.$eval('[aria-labelledby="h-ev"]', el => el.classList.contains("folded")) && !(await page.isVisible("#quickev")));
  await page.click('[aria-labelledby="h-ev"] .foldbtn');
  check("다시 펼치기", await page.isVisible("#quickev") && (await page.getAttribute('[aria-labelledby="h-ev"] .foldbtn', "aria-expanded")) === "true");
  await page.fill("#qe-t", "[테스트] 치과"); await page.fill("#qe-h", "15:30"); await page.click("#quickev button");
  await page.waitForSelector(".toast"); await page.waitForFunction(() => (document.querySelector('[aria-labelledby="h-ev"]')?.textContent || "").includes("[테스트] 치과"));
  check("빠른 일정 넣기 → 알림 + 일정 카드에 바로 보임", /일정에 넣었어요/.test(await page.textContent("#toasts")));
  await page.click(".toast .tx");
  check("알림 닫기 버튼 → 사라짐", !(await page.$$eval(".toast", els => els.some(e => /일정에 넣었어요/.test(e.textContent)))));
  await axe(page, "홈(카드 접기·빠른 일정)");

  // ---------- 대화 ----------
  await page.click('.nav a[data-tab="chat"]'); await page.waitForSelector("#msgs");
  check("대화: 채널 5개 + 말할 수 있는 에이전트 표시", (await page.$$(".chanbar .chip")).length === 5 && /말할 수 있는 에이전트/.test(await page.textContent(".chatcard")));
  await page.fill("#saytext", "안녕 다들! 오늘도 잘 부탁해"); await page.keyboard.press("Enter");
  await page.waitForSelector('.msg.owner:has-text("잘 부탁해")');
  check("Enter 로 보내기 → 바로 보임", true);
  await page.fill("#saytext", "내 비밀번호: hunter2!x"); await page.click("#sayform button");
  const tb = await page.waitForSelector(".toast.bad", { timeout: 5000 }).catch(() => null);
  check("비밀값은 화면에서도 막힘(안내)", !!tb && /비밀값/.test(await tb.textContent()));
  await shot(page, "phone-2-chat"); await axe(page, "대화");

  // ---------- 에이전트 연결 (코드 → 봇이 연결 → 창에 연결됨) ----------
  await page.click('.nav a[data-tab="agents"]'); await page.waitForSelector("#main .rowbtn");
  // 키 입력형(호스트형): 고르기 → 입력(키·모델·주의) 단계
  await page.click('button[data-act="connectAgent"] >> nth=0'); await page.waitForSelector("dialog[open] .pcard");
  check("에이전트 추가: 키 입력형은 'API 키'(서버가 대신 호출)", /API 키/.test(await page.textContent('dialog[open] .pcard[data-pid="gemini"]')) && /API 키/.test(await page.textContent('dialog[open] .pcard[data-pid="upstage-solar"]')));
  await page.click('.pcard[data-pid="gemini"]'); await page.click('#dlgbtns button[value=ok]'); await page.waitForSelector("dialog[open] #hw-key");
  check("마법사 2단계: 키·모델·연결 시험 + Gemini 무료 키 경고", (await page.inputValue("#hw-model")).length > 0 && /무료 키/.test(await page.textContent("dialog[open] .note.warn")) && (await page.locator('#dlgbtns button[value=test]').count()) === 1 && /2입력/.test((await page.textContent("dialog[open] .steps li.now")).replace(/\s/g, "")));
  await axe(page, "마법사 입력");
  await page.click('#dlgbtns button[value=cancel]');
  await page.click('button[data-act="connectAgent"] >> nth=0'); await page.waitForSelector("dialog[open] .pcard");
  { const ids = await page.$$eval("dialog[open] .pcard", bs => bs.map(b => b.dataset.pid));
    check("에이전트 추가: 연결 AI 목록(직접 연결 먼저, 추천 순)", ids.length >= 40 && ids[0] === "atrium-agent-code", ids.slice(0, 5));
    check("에이전트 추가: 한국어 특화 배지", /한국어 특화/.test(await page.textContent('dialog[open] .pcard[data-pid="upstage-solar"]'))); }
  await page.click('[data-pf="code"]');
  check("에이전트 추가: 종류 거르기(코딩 에이전트)", await page.isVisible('.pcard[data-pid="claude-code"]') && !(await page.isVisible('.pcard[data-pid="n8n"]')));
  await page.click('.pcard[data-pid="claude-code"]');
  check("고르면 이름 채우기(Claude Code)", (await page.inputValue("#pf-name")) === "Claude Code");
  await page.click('[data-pf="all"]'); await page.click('.pcard[data-pid="atrium-agent-code"]'); await page.fill("#pf-name", "Cue");
  await page.click('#dlgbtns button[value=ok]'); await page.waitForSelector("dialog[open] .code");
  const code = (await page.textContent("dialog .code")).trim(), instr = await page.inputValue("#cn-text");
  { const b = await badgeOf(page, "dialog .badge.perm");
    check("권한 배지(연결 창): 연결 전 '권한 없음'", b?.level === "none" && /권한 없음/.test(b.text) && b.icon, JSON.stringify(b)); }
  check("연결 코드(8자리) + 안내문(코드·확인 주소)", /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code) && instr.includes(code) && instr.includes("/api/pending"));
  check("안내문은 POST 연결만(GET ?code= 대체 방법 없음)", instr.includes("POST") && !instr.includes("?code="));
  await shot(page, "phone-3-connect"); await axe(page, "에이전트 연결 창");
  const res = await fetch(`${srv.url}/api/connect?code=${code}`).then(r => r.json()); // ← 에이전트(Cue)가 안내문대로 연결
  await page.waitForSelector("dialog", { state: "hidden", timeout: 8000 }).catch(() => {});
  const t1 = await page.waitForSelector(".toast:has-text('연결됨')", { timeout: 6000 }).catch(() => null);
  check("에이전트가 연결하면 화면이 바로 알려 줌", !!res.code && !!t1);

  // ---------- 권한 배지 (#41): 목록 · 프로필에서 권한 없음 → 보기만 → 직접 변경 가능 ----------
  await go(page, "#/agents", '#main a.rowbtn:has-text("Cue")');
  const cueRow = '#main a.rowbtn:has-text("Cue") .badge.perm';
  { const b = await badgeOf(page, cueRow); check("권한 배지(목록): 새 에이전트는 '권한 없음' + 아이콘", b?.level === "none" && /권한 없음/.test(b.text) && b.icon, JSON.stringify(b)); }
  await page.click('#main a.rowbtn:has-text("Cue")'); await page.waitForSelector(".permline .badge.perm");
  const cueId = (await page.getAttribute(".permline .badge.perm", "data-permbadge"));
  await page.check(`input[data-perm][data-area="schedule"][data-mode="read"]`); await page.waitForSelector('.permline .badge.perm[data-perm-level="read"]');
  { const b = await badgeOf(page, ".permline .badge.perm"); check("권한 배지(프로필): 일정 보기만 켜면 '보기만' + 영역 내용", /보기만/.test(b?.text) && /일정 보기/.test(b.title) && /일정 보기/.test(await page.textContent(`[data-permdetail="${cueId}"]`)), JSON.stringify(b)); }
  await page.check(`input[data-perm][data-area="schedule"][data-mode="write"]`); await page.waitForSelector('.permline .badge.perm[data-perm-level="write"]');
  { const b = await badgeOf(page, ".permline .badge.perm"); check("권한 배지(프로필): 수정 하나라도 켜면 '직접 변경 가능'", /직접 변경 가능/.test(b?.text) && /일정 보기·수정/.test(b.title), JSON.stringify(b)); }
  await page.check(`input[data-perm][data-area="money"][data-mode="read"]`); await page.waitForSelector(".toast:has-text('가계부 보기 허용')");
  await keepShot(page, "badge-2-profile");
  await axe(page, "권한 배지(프로필)");
  await go(page, "#/agents", cueRow);
  { const b = await badgeOf(page, cueRow); check("권한 배지(목록): 다시 열어도 '직접 변경 가능' · 영역별 내용(title)", b?.level === "write" && /일정 보기·수정, 가계부 보기/.test(b.title), JSON.stringify(b)); }
  await keepShot(page, "badge-1-list");
  await go(page, "#/", "#h-agents");
  check("권한 배지(홈 에이전트 카드)", (await badgeOf(page, `#main [data-permbadge="${cueId}"]`))?.level === "write");
  // 원래대로 끄기 (아래 시험은 '처음엔 모두 꺼짐'을 봄)
  await go(page, `#/agents/${cueId}`, ".permline");
  await page.click('button[data-act="revokeAgent"]'); await page.click('#dlgbtns button[value="ok"]');
  await page.waitForSelector('.permline .badge.perm[data-perm-level="none"]');
  check("권한 배지: 모두 끄면 '권한 없음'", /권한 없음/.test(await page.textContent(".permline")));
  const cue = agentClient(srv.url, res.code);
  await cue("/api/messages", { method: "POST", body: { channel: "general", text: "[테스트] 서버 로그인 시도가 이상하게 많아요" } }); await sleep(800);
  await cue("/api/messages", { method: "POST", body: { channel: "security", text: "[테스트] 서버 로그인 시도가 이상하게 많아요" } });
  await go(page, "#/chat", "#msgs"); await page.click('.chanbar [data-ch="security"]'); await page.waitForSelector('.msg.agent:has-text("로그인 시도")');
  check("보안 채널에 에이전트 보안 알림, 일반에는 안 올라감", true);
  { // [클로드1] L-11 AI 답 신고: 에이전트 글에만 단추 → 이유 골라 신고 → "신고함"
    const msg = page.locator('.msg.agent:has-text("로그인 시도")').last();
    check("신고: 에이전트 글에 신고 단추, 사람 글에는 없음", await msg.locator("button.rep").count() === 1 && await page.locator(".msg.owner button.rep").count() === 0);
    await msg.locator("button.rep").click(); await page.waitForSelector("#dlg[open] fieldset.reasons");
    await axe(page, "신고 창");
    await page.check('#dlg input[name=reason][value=false]'); await page.fill("#rep-note", "[테스트] 시험 신고");
    await page.click('#dlgbtns button[value=ok]'); await page.waitForSelector('.msg.agent:has-text("로그인 시도") button.rep:disabled');
    check("신고: 보내면 창이 닫히고 단추가 '신고함'", !(await page.isVisible("#dlg[open]")) && (await msg.locator("button.rep").textContent()) === "신고함");
  }
  await page.click('.chanbar [data-ch="general"]'); await page.waitForSelector("#msgs");
  check("일반 채널에는 없음", !(await page.textContent("#msgs")).includes("로그인 시도"));
  await go(page, "#/", "#h-sec");
  check("홈 보안 알림 카드에 보임", /로그인 시도/.test(await page.textContent("#h-sec + *, section:has(#h-sec)")));

  // ---------- API 키 에이전트 (서버는 src/phase1, 아직 안 합쳐졌으면 안내만) ----------
  await go(page, "#/agents", "#main .rowbtn");
  { // 서버(1단계)가 합쳐져 있으면 만들기 버튼, 아니면 안내만 (합친 뒤 클로드1이 바꿈)
    const merged = (await page.evaluate(() => fetch("/api/atrium/meta", { headers: { "x-requested-with": "atrium" } }).then(r => r.status))) === 200;
    check(merged ? "API 키 연결: 서버 합쳐짐 → 만들기 버튼" : "API 키 연결: 서버 합치기 전에는 안내만",
      merged ? (await page.locator('[data-act="newApiAgent"]').count()) > 0 : /합쳐지면 열려요/.test(await page.textContent("#main")));
  }
  // 클로드1 서버 모양(routes.js)을 흉내 내서 화면 흐름을 확인
  const fake = { agents: [], chat: [], posted: null };
  await page.route("**/api/atrium/**", async (rt) => {
    const u = new URL(rt.request().url()), m = rt.request().method(), p = u.pathname.replace("/api/atrium/", "");
    const j = (status, body) => rt.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (p === "meta") return j(200, { ok: true, presets: [{ id: "openai", provider: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1" }, { id: "anthropic", provider: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com/v1" }, { id: "custom", provider: "openai", label: "다른 OpenAI 호환 주소", baseUrl: "" }], scopes: [{ key: "chat.reply", label: "답하기", desc: "메시지에 답해요", ready: true }, { key: "ledger.read", label: "가계부 보기", desc: "가계부를 읽어요", ready: false }, { key: "schedule.write", label: "일정 초안", desc: "일정 초안을 넣어요(확인해야 확정)", ready: true }] });
    if (p === "agents" && m === "GET") return j(200, { ok: true, agents: fake.agents });
    if (p === "agents" && m === "POST") { fake.posted = JSON.parse(rt.request().postData()); const a = { id: "a0123456789ab", name: fake.posted.name, kind: "api", status: "connected", enabled: true, scopes: { "chat.reply": true, "ledger.read": false, "schedule.write": false }, api: { provider: fake.posted.provider, baseUrl: fake.posted.baseUrl, model: fake.posted.model, keyLast4: fake.posted.apiKey.slice(-4) } }; fake.agents.push(a); return j(201, { ok: true, agent: a }); }
    if (p === "agents/a0123456789ab" && m === "GET") return j(200, { ok: true, agent: fake.agents[0] });
    if (p.startsWith("agents/a0123456789ab/chat") && m === "GET") return j(200, { ok: true, messages: fake.chat });
    if (p === "agents/a0123456789ab/chat" && m === "POST") { const t = JSON.parse(rt.request().postData()).text; fake.chat.push({ role: "owner", text: t, at: Date.now() }, { role: "agent", text: "네, 확인했어요", at: Date.now() }); return j(200, { ok: true, reply: "네, 확인했어요" }); }
    if (p === "agents/a0123456789ab/scopes" && m === "PUT") { Object.assign(fake.agents[0].scopes, JSON.parse(rt.request().postData()).scopes); return j(200, { ok: true, agent: fake.agents[0] }); }
    return j(404, { ok: false, error: "없는 주소예요" });
  });
  await page.evaluate(() => { location.hash = "#/"; }); await page.reload(); await page.waitForSelector("#main");
  await go(page, "#/agents", 'button[data-act="newApiAgent"]');
  await page.click('button[data-act="newApiAgent"]'); await page.waitForSelector("#ak-key");
  await page.click('[data-preset="anthropic"]');
  check("제공사 고르면 이름 채움", (await page.inputValue("#ak-name")) === "Anthropic");
  await page.fill("#ak-model", "claude-sonnet-5-5"); await page.fill("#ak-key", "sk-test-0000000000wxyz");
  await page.click('#dlgbtns button[value="ok"]'); await page.waitForSelector("#apiform");
  check("만들기: provider·주소·모델·키가 서버로", fake.posted?.provider === "anthropic" && fake.posted.baseUrl === "https://api.anthropic.com/v1" && fake.posted.model === "claude-sonnet-5-5" && fake.posted.kind === "api", JSON.stringify(fake.posted));
  check("화면에는 키 끝 4자리만", /…wxyz/.test(await page.textContent("#main")) && !(await page.content()).includes("sk-test-0000000000wxyz"));
  await page.fill("#apitext", "내일 일정 알려줘"); await page.click("#apiform button");
  await page.waitForSelector('#apimsgs .msg.agent:has-text("확인했어요")');
  check("바로 대화: 보낸 글과 답이 보임", /내일 일정 알려줘/.test(await page.textContent("#apimsgs")));
  check("준비 중 권한은 잠김", await page.isDisabled('input[data-apiscope="ledger.read"]'));
  { const b = await badgeOf(page, ".permline .badge.perm"); check("권한 배지(API 키 에이전트): 답하기만이면 '권한 없음'", b?.level === "none", JSON.stringify(b)); }
  await page.check('input[data-apiscope="schedule.write"]'); await page.waitForSelector('.permline .badge.perm[data-perm-level="draft"]');
  { const b = await badgeOf(page, ".permline .badge.perm"); check("권한 배지(API 키 에이전트): 일정 초안만 켜면 '초안만 작성'", /초안만 작성/.test(b?.text) && /일정 초안/.test(b.title), JSON.stringify(b)); }
  await go(page, "#/agents", 'a.rowbtn[href^="#/api-agents/"] .badge.perm');
  check("권한 배지(API 키 에이전트 목록)", (await badgeOf(page, 'a.rowbtn[href^="#/api-agents/"] .badge.perm'))?.level === "draft");
  await axe(page, "API 키 에이전트");
  await page.unroute("**/api/atrium/**");
  await page.evaluate(() => { location.hash = "#/"; }); await page.reload(); await page.waitForSelector("#main");

  // ---------- 규칙 시험 · 정보 공유 ----------
  await go(page, "#/agents", "#main .rowbtn");
  await page.click('#main a.rowbtn:has-text("보안 지킴이")'); await page.waitForSelector("#tryform");
  await page.selectOption("#try-ex", "로그인 시도가 5번 실패했어요");
  await page.click("#tryform button"); await page.waitForFunction(() => /막혔어요|올라갔어요|중복/.test(document.querySelector("#try-out")?.textContent || ""));
  const tryOut = await page.textContent("#try-out");
  check("규칙 시험: 일반에 보안 이야기 → 막힘(주제 규칙)", /막혔어요 \(주제 규칙\)/.test(tryOut), tryOut);
  await shot(page, "phone-4-agent"); await axe(page, "에이전트 상세");
  { // 21시 검수: 단톡방 안 = 하단 탭 숨김, '대화' 탭이 켜짐, 입력 안내 한 줄
    const rl = await page.evaluate(() => fetch("/api/rooms").then(r => r.json()));
    const rid = (rl.rooms || [])[0]?.id;
    if (rid) {
      await page.goto(`${srv.url}/#/rooms/${rid}`); await page.waitForSelector("#roomform");
      check("단톡방 안에서는 하단 탭 숨김(휴대폰)", !(await page.isVisible(".nav a[data-tab=home]")));
      check("단톡방은 '대화' 탭", (await page.getAttribute('.nav a[data-tab="chat"]', "aria-current")) === "page" && (await page.getAttribute('.nav a[data-tab="more"]', "aria-current")) !== "page");
      check("단톡 입력 안내 한 줄", await page.$eval("#roomtext", el => el.placeholder.length <= 20 && el.scrollHeight <= el.clientHeight + 2));
      check("단톡방 왼쪽 위 '나가기'", await page.isVisible("#backlink .backtxt") && (await page.getAttribute("#backlink", "aria-label")) === "단톡방 나가기");
      await page.click("#backlink"); await page.waitForFunction(() => location.hash === "#/rooms"); await page.waitForSelector(".nav a[data-tab=home]", { state: "visible", timeout: 5000 }).catch(() => {});
      check("나가기 → 단톡 목록, 아래 탭 다시 보임", await page.isVisible(".nav a[data-tab=home]") && !(await page.isVisible("#backlink .backtxt")));
      await page.goto(`${srv.url}/#/rooms/${rid}`); await page.waitForSelector("#roomform");
      await page.goto(`${srv.url}/#/`); await page.waitForSelector("#main .card.team");
      check("방을 나오면 하단 탭 다시 보임", await page.isVisible(".nav a[data-tab=home]"));
    } else check("단톡방 목록에 방이 있음", false, JSON.stringify(rl).slice(0, 200));
  }
  { // [클로드1] P1-1: 방에 들어가면 최신 글(맨 아래) · 부르지 않은 글에 "○○ 맡음" 배지 · 답장 인용 한 줄
    const ag = await page.evaluate(() => fetch("/api/agents").then(r => r.json()));
    const cueId = (ag.agents || []).find(a => a.name === "Cue")?.id;
    const mk = await page.evaluate((id) => fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "atrium" }, body: JSON.stringify({ name: "P1-1 시험방", members: [id] }) }).then(r => r.json()), cueId);
    const rid2 = mk.room?.id;
    check("단톡방: 시험방 만들기", !!rid2, JSON.stringify(mk).slice(0, 200));
    for (let i = 1; i <= 10; i++) await page.evaluate(([rid, t]) => fetch(`/api/rooms/${rid}/messages`, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "atrium" }, body: JSON.stringify({ text: t }) }), [rid2, `시험 글 ${i} — 방이 화면보다 길어지도록 여러 줄을 채워요. 이번 주 일정과 장보기 목록을 같이 정리해 봐요.`]);
    const last = await page.evaluate((rid) => fetch(`/api/rooms/${rid}/messages`, { method: "POST", headers: { "content-type": "application/json", "x-requested-with": "atrium" }, body: JSON.stringify({ text: "이번 달 예산 남은 거 누가 알려 줄래?" }) }).then(r => r.json()), rid2);
    const lastId = last.message?.id;
    await page.goto(`${srv.url}/#/rooms/${rid2}`); await page.waitForSelector("#roomform"); await page.waitForTimeout(300);
    check("단톡방: 들어가면 맨 아래(최신 글)가 보임", await page.evaluate(() => { const se = document.scrollingElement; return se.scrollHeight > innerHeight + 200 && se.scrollTop + innerHeight >= se.scrollHeight - 4; }));
    check("단톡방: 아직 아무도 안 맡은 글엔 배지 없음", await page.$eval(`#roommsgs li[data-id="${lastId}"]`, el => el.hasAttribute("data-open") && !el.querySelector(".badge.claim")));
    const said = await cue(`/api/agent/rooms/${rid2}/messages`, { method: "POST", body: { text: "여가비 3만 원 남았어요. 지난주에 장보기로 4만 원을 썼고, 다음 주 모임비는 아직 안 냈어요.", replyTo: lastId } });
    check("단톡방: 에이전트가 부르지 않은 글에 답함", said.status === 201, JSON.stringify(said.data).slice(0, 200));
    const claimed = await page.waitForSelector(`#roommsgs li[data-id="${lastId}"] .badge.claim`, { timeout: 9000 }).then(() => true).catch(() => false);
    check("단톡방: 새로 맡으면 원래 글에 '○○ 맡음' 배지(새로 고침 없이)", claimed && (await page.textContent(`#roommsgs li[data-id="${lastId}"] .badge.claim`)).trim() === "Cue 맡음");
    check("단톡방: 맨 아래를 보고 있으면 새 답으로 따라 내려감", await page.evaluate(() => { const se = document.scrollingElement; return se.scrollTop + innerHeight >= se.scrollHeight - 4; }));
    check("단톡방: 답장 인용은 한 줄(말줄임)", await page.$eval("#roommsgs li.agent .re", el => { const cs = getComputedStyle(el); return cs.whiteSpace === "nowrap" && cs.textOverflow === "ellipsis" && el.getBoundingClientRect().height < parseFloat(cs.lineHeight) * 1.6; }));
    await page.reload(); await page.waitForSelector(`#roommsgs li[data-id="${lastId}"] .badge.claim`);
    check("단톡방: 다시 열어도 '맡음' 배지 유지", (await page.textContent(`#roommsgs li[data-id="${lastId}"] .badge.claim`)).trim() === "Cue 맡음");
    await shot(page, "phone-room-claim"); await axe(page, "단톡방(맡음 배지)");
  }
  await go(page, "#/settings/sharing", ".permcards");
  check("주제 규칙: 보안은 항상(꺼짐 불가)", await page.isDisabled('input[data-topic="security"]') && await page.isChecked('input[data-topic="security"]'));
  const cueSpeak = await page.$('#main section:has-text("Cue") input[data-speak][data-ch="money"]');
  await cueSpeak.check(); const t2 = await page.waitForSelector(".toast:has-text('말하기 허용')", { timeout: 5000 }).catch(() => null);
  check("말하는 곳 켜기 → 기록됨 안내", !!t2);
  check("정보 공유는 모두 꺼짐(처음)", await page.$$eval("input[data-perm]", els => els.every(e => !e.checked)));
  await shot(page, "phone-5-sharing"); await axe(page, "정보 공유 · 말하는 곳");

  // ---------- 계정 · 내보내기 · 정책 ----------
  await go(page, "#/settings/account", "#h-pk");
  const acc = await page.textContent("#main");
  check("계정: 패스키 1 · 지금 이 기기 · 동의 3개", (await page.$$('section:has(#h-pk) li')).length === 1 && /지금 이 기기/.test(acc) && (await page.$$('section:has(#h-cons) li')).length === 3);
  await axe(page, "계정");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button[data-act="exportData"]')]);
  const exported = JSON.parse(readFileSync(await dl.path(), "utf8"));
  check("내 데이터 내보내기(JSON, 에이전트 코드 없음)", exported.app === "Atrium" && exported.account?.name === "주인" && exported.messages.length > 0 && !JSON.stringify(exported).includes(res.code));
  await shot(page, "phone-6-account");
  await go(page, "#/settings", 'button[data-act="logout"]'); await page.click('button[data-act="logout"]');
  await page.waitForSelector("#lock:not([hidden])");
  await page.click("#pklogin"); await page.waitForSelector("#app:not([hidden]) #main .card");
  check("로그아웃 → 패스키로 다시 로그인(아이디 없이)", true);
  await page.goto(`${srv.url}/privacy.html`); await page.waitForSelector("h1");
  check("개인정보 처리방침 페이지(항목·보관 기간·권리)", /처리하는 개인정보/.test(await page.textContent("main")) && /보관 기간/.test(await page.textContent("main")) && /권리/.test(await page.textContent("main")));
  await axe(page, "개인정보 처리방침"); await shot(page, "phone-7-privacy");
  await page.goto(`${srv.url}/terms.html`); check("이용약관 페이지", /제1조/.test(await page.textContent("main"))); await axe(page, "이용약관");

  // 나머지 탭 (일정·돈·알림함) 접근성
  for (const [h, sel, name] of [["#/schedule", ".cal", "일정"], ["#/money", ".bars", "돈"], ["#/inbox", ".inboxitem", "알림함"]]) { await go(page, h, sel); await axe(page, name); }

  // 오류 상태 · 세션 끝
  await page.route("**/api/**", r => r.abort());
  await page.goto(`${srv.url}/#/money`); await sleep(300); await page.evaluate(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
  await page.waitForSelector("#banner:not([hidden])");
  check("오류 상태: 띠 + 다시 시도", /연결할 수 없어요/.test(await page.textContent("#banner")));
  await page.unroute("**/api/**"); await page.click("#bannerretry"); await page.waitForSelector(".bars");
  check("다시 시도하면 돌아옴", await page.isHidden("#banner"));
  await ctx.clearCookies(); await page.goto(`${srv.url}/#/inbox`); await page.waitForSelector("#lock:not([hidden])");
  check("세션이 없으면 로그인 화면", await page.isVisible("#pklogin"));
  await ctx.close();

  // ---------- 넓은 화면 (어둡게) · 아이디·비밀번호 가입 ----------
  const wide = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, colorScheme: "dark", locale: "ko-KR", timezoneId: "Asia/Seoul" });
  const p2 = await wide.newPage(); watch(p2, "wide");
  await p2.goto(srv.url); await p2.waitForSelector("#lock:not([hidden])");
  await p2.click("#tab-signup"); await p2.click('#su-method [data-m="password"]');
  await p2.fill("#su-name", "테스트"); await p2.fill("#su-login", "tester1"); await p2.fill("#su-pw", "wide-screen-pw9"); await p2.fill("#su-pw2", "wide-screen-pw9");
  await p2.check("#c-all"); await p2.click("#signupbtn"); await p2.waitForSelector("#main .card");
  check("아이디·비밀번호 가입 → 홈(다른 사용자 데이터 없음)", !/Cue/.test(await p2.textContent("#main")));
  check("넓은 화면: 왼쪽 메뉴(설정·더보기 포함 8개)", (await p2.$$eval(".nav a", els => els.filter(e => getComputedStyle(e).display !== "none").length)) === 8);
  check("넓은 화면 홈: 카드가 여러 열(벽돌식)", await p2.$eval("#main .dgrid", el => parseInt(getComputedStyle(el).columnCount) >= 3 && new Set([...el.querySelectorAll(":scope > .card")].map(c => Math.round(c.getBoundingClientRect().left))).size >= 3));
  await shot(p2, "wide-1-home"); await axe(p2, "홈(어둡게)");
  await go(p2, "#/chat", "#msgs"); await shot(p2, "wide-2-chat"); await axe(p2, "대화(어둡게)");
  await go(p2, "#/settings/sharing", ".permcards"); await shot(p2, "wide-3-sharing");
  await go(p2, "#/agents", "#main .badge.perm"); await axe(p2, "에이전트 목록 · 권한 배지(어둡게)");
  await go(p2, "#/more", "#main"); await axe(p2, "더보기(어둡게)");
  await wide.close();

  // ---------- 아주 좁은 화면 (320px): 아래 탭 5개가 넘치지 않음 ----------
  const narrow = await browser.newContext({ viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, colorScheme: "light", locale: "ko-KR", timezoneId: "Asia/Seoul" });
  const p3 = await narrow.newPage(); watch(p3, "narrow");
  await p3.goto(srv.url); await p3.waitForSelector("#lock:not([hidden])");
  await p3.click("#tab-signup"); await p3.click('#su-method [data-m="password"]');
  await p3.fill("#su-name", "좁은화면"); await p3.fill("#su-login", "narrow1"); await p3.fill("#su-pw", "narrow-screen-pw9"); await p3.fill("#su-pw2", "narrow-screen-pw9");
  await p3.check("#c-all"); await p3.click("#signupbtn"); await p3.waitForSelector("#main .card");
  await go(p3, "#/agents", "#main .badge.perm");
  check("좁은 화면(320px): 가로 스크롤 없음", await p3.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check("좁은 화면(320px): 아래 탭 5개가 한 줄 안에", await p3.$$eval(".nav a:not(.wideonly)", els => { const v = els.filter(e => getComputedStyle(e).display !== "none"); return v.length === 5 && v.every(e => e.getBoundingClientRect().right <= window.innerWidth + 0.5 && e.getBoundingClientRect().top === v[0].getBoundingClientRect().top); }));
  check("좁은 화면(320px): 탭 글자가 칸을 넘지 않음", await p3.$$eval(".nav a:not(.wideonly)>span", els => els.every(e => e.scrollWidth <= e.clientWidth + 1)));
  await keepShot(p3, "badge-3-narrow"); await axe(p3, "에이전트(320px)");
  await narrow.close();

  // ---------- 친구 · AI 일정 맞추기 (두 계정, 휴대폰 화면) ----------
  {
    const mk = async (name, login) => { const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 }); const pg = await c.newPage(); watch(pg, "friend-" + login);
      const r = await pg.request.post(srv.url + "/api/auth/signup/password", { headers: { "x-requested-with": "atrium" }, data: { name, login, password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: false } });
      check(`친구 화면: ${name} 가입`, r.ok(), await r.text()); return { c, pg }; };
    const fa = await mk("하늘", "haneul01"), fb = await mk("바다", "bada0001");
    const post = (pg, path, data) => pg.request.post(srv.url + path, { headers: { "x-requested-with": "atrium" }, data }).then(r => r.json());
    await fa.pg.goto(srv.url + "/#/friends"); await fa.pg.waitForSelector("#main [data-act=friendAdd]");
    await fa.pg.click("[data-act=friendAdd]"); await fa.pg.click("#frmake"); await fa.pg.waitForSelector("#frout:not([hidden])");
    const code = await fa.pg.textContent("#frcode");
    check("친구 화면: 코드 만들기", /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(code || ""), code);
    await axe(fa.pg, "친구 추가 창"); await fa.pg.keyboard.press("Escape");
    await fb.pg.goto(srv.url + "/#/friends"); await fb.pg.waitForSelector("#main [data-act=friendAdd]");
    await fb.pg.click("[data-act=friendAdd]"); await fb.pg.fill("#fc", code); await fb.pg.click("#dlgbtns button[value=ok]");
    await fb.pg.waitForSelector("#frtitle", { timeout: 15000 });
    check("친구 화면: 코드 넣으면 친구 대화로 감", (await fb.pg.textContent("#frtitle")).includes("하늘"));
    await fb.pg.fill("#frtext", "하늘아 이번 주 볼까?"); await fb.pg.press("#frtext", "Enter");
    await fb.pg.waitForSelector("#frmsgs li.msg.mine");
    const aUid = (await (await fa.pg.request.get(srv.url + "/api/friends")).json()).friends[0].uid;
    await fa.pg.goto(srv.url + "/#/friends/" + aUid); await fa.pg.waitForSelector("#frmsgs");
    check("친구 화면: 상대 글이 보임", (await fa.pg.textContent("#frmsgs")).includes("이번 주 볼까"));
    await fa.pg.click("[data-act=meetNew]"); await fa.pg.fill("#mt", "점심"); await fa.pg.click("#dlgbtns button[value=ok]");
    await fa.pg.waitForSelector("#frmeets .meet.waiting", { timeout: 15000 });
    check("친구 화면: 일정 맞추기 카드(기다림)", true);
    const bUid = (await (await fb.pg.request.get(srv.url + "/api/friends")).json()).friends[0].uid;
    await fb.pg.goto(srv.url + "/#/friends/" + bUid); await fb.pg.waitForSelector("#frmeets .meet.asking");
    await keepShot(fb.pg, "phone-friend-asking"); await axe(fb.pg, "친구 대화(약속 물어봄)");
    await fb.pg.click("#frmeets [data-do=share]"); await fb.pg.waitForSelector("#frmeets .meet.proposed", { timeout: 15000 });
    await fb.pg.click("#frmeets .meet.proposed [data-do=pick]"); await fb.pg.waitForSelector("#frmeets .meet.picked", { timeout: 15000 });
    await fa.pg.reload(); await fa.pg.waitForSelector("#frmeets [data-do=confirm]");
    await fa.pg.click("#frmeets [data-do=confirm]"); await fa.pg.waitForSelector("#frmeets .meet.agreed", { timeout: 15000 });
    check("친구 화면: 고르고 확정하면 확정 카드", true);
    await keepShot(fa.pg, "phone-friend-agreed");
    await fa.pg.goto(srv.url + "/#/friends"); await fa.pg.waitForSelector("#main .rowbtn[href^='#/friends/']");
    await keepShot(fa.pg, "phone-friend-list"); await axe(fa.pg, "친구 목록");
    check("친구 화면: 가로 스크롤 없음", await fa.pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await fa.c.close(); await fb.c.close();
  }
  check("페이지 오류·CSP 위반 없음", problems.length === 0, problems.join(" | "));
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await browser.close(); await srv.stop();
}
console.log(`\n${pass} 통과 / ${fail} 실패 · 그림: screenshots/`);
process.exit(fail ? 1 : 0);
