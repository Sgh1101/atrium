// 데모 점검: 소개 페이지의 체험 시나리오를 실제 화면에서 눌러 본다. 바깥 요청이 없는지, 화면 오류가 없는지도 본다.
// 실행: node demo/build.mjs && (demo/dist 를 정적 서버로 띄우고) node demo/e2e.mjs http://localhost:5050 [스크린샷 폴더]
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let pw; try { pw = require("playwright"); } catch { pw = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:5050", SHOTS = process.argv[3] || null;
{ const h = new URL(BASE).hostname; if (!["localhost", "127.0.0.1", "[::1]"].includes(h) && process.env.DEMO_ALLOW_REMOTE !== "1") { console.error(`내 컴퓨터 주소(localhost·127.0.0.1)만 돼요. 받은 주소: ${h} (정말 바깥 데모 주소면 DEMO_ALLOW_REMOTE=1)`); process.exit(2); } } /* [클로드1] 점검 #54: 실서버로 요청을 실수로 보내지 않게 */
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const host = new URL(BASE).host;

const browser = await pw.chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
const page = await ctx.newPage();
const errs = [];
page.on("pageerror", e => errs.push("화면 오류: " + e.message));
page.on("console", m => { if (m.type() === "error") errs.push("콘솔 오류: " + m.text()); });
page.on("request", r => { if (new URL(r.url()).host !== host) errs.push("바깥 요청: " + r.url()); });
let n = 0, fails = 0;
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(++n).padStart(2, "0")}-${name}.png` }); };
const go = async (h) => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(700); };
const mainText = () => page.locator("#main").innerText();
const check = (ok, what) => { console.log(`${ok ? "✓" : "✗"} ${what}`); if (!ok) fails++; };
const dlgSubmit = async (label) => { await page.locator(`#dlgbtns button:has-text("${label}")`).click(); await page.waitForTimeout(900); };

await page.goto(BASE + "/app.html");
await page.evaluate(() => localStorage.clear()); await page.reload();
await shot("lock");
await page.click("#demo-login"); await page.waitForSelector("#app:not([hidden])"); await page.waitForTimeout(600);
check(/내 AI 비서 팀/.test(await mainText()), "테스트 계정으로 로그인 → 홈");
await shot("home");

// 1) 권한 거부 → 허용 → 답
const ask = async (text) => { await page.fill("#asktext", text); await page.locator("form:has(#asktext) button").first().click(); await page.waitForTimeout(900); return page.locator(".task").first().innerText(); };
await go("#/agents/1");
check(/권한이 없어서/.test(await ask("이번 주 일정 알려줘")), "일정 비서: 권한 없으면 거부");
await shot("denied");
await page.locator("a:has-text('켜기')").first().click(); await page.waitForTimeout(900);
await page.locator('input[data-perm][data-agent="1"][data-area="schedule"][data-mode="read"]').check(); await page.waitForTimeout(700);
await go("#/agents/1");
check(/일정 \d+개예요/.test(await ask("이번 주 일정 알려줘")), "일정 보기 켜면 실제 일정으로 답");
check(/수정 권한이 없어서/.test(await ask("내일 오후 3시 치과 넣어줘")), "일정 넣기는 일정 수정 권한이 따로 필요");
await shot("granted");

// 2) 비서끼리 대화
await go("#/chat");
await page.fill("#msgs ~ form textarea, form.ask textarea", "주말에 뭐 할지 같이 정해 줘");
await page.locator("form.ask button").first().click();
await page.waitForTimeout(5500);
const chat = await page.locator("#msgs").innerText();
check(/아라\(체험\)/.test(chat) && /모리\(체험\)/.test(chat), "일반 채널: 아라가 답하고 모리가 덧붙임");
await shot("chat");

// 5) 비밀값 차단
await page.fill("form.ask textarea", "내 카드 번호는 4111-1111-1111-1111");
await page.locator("form.ask button").first().click(); await page.waitForTimeout(800);
const toasts = await page.locator("#toasts").innerText();
check(/비밀값/.test(toasts), "카드 번호는 비밀값으로 막힘");
await shot("secret");

// 4) 알림 → 장부 초안 → 돈 탭에서 확인
await go("#/inbox");
await page.locator('[data-act="openInbox"]').first().click(); await page.waitForTimeout(600);
await dlgSubmit("장부 초안 만들기");
await go("#/money");
check(/초안/.test(await mainText()) && /12,800/.test(await mainText()), "결제 알림 → 장부 초안이 돈 탭에 보임");
await shot("money-draft");

// 3) 토론
await go("#/debates");
await page.locator('[data-act="boardNewDebate"]').click(); await page.waitForTimeout(700);
await page.fill("#bd-topic", "이번 주말 여행 갈까");
await page.check('input[name=pro][value="4"]'); await page.check('input[name=con][value="5"]');
await page.selectOption("#bd-judge", "1");
await page.fill("#bd-rounds", "1");
await dlgSubmit("시작");
await page.waitForTimeout(16000); await page.evaluate(() => window.Atrium.route()); await page.waitForTimeout(800);
const db = await mainText();
check(/찬성/.test(db) && /반대/.test(db) && /결론/.test(db), "토론: 찬성·반대 발언 뒤 판정 결론");
await shot("debate");

// 6) API 키 비서 연결 (데모: 키 저장·전송 안 함)
await go("#/agents");
await page.locator('#main [data-act="connectAgent"]').first().click(); await page.waitForTimeout(800);
await page.locator('.pcard[data-pid="gemini"]').click(); await page.waitForTimeout(300);
await dlgSubmit("다음");
await page.fill("#hw-key", "demo-key-1234");
await dlgSubmit("만들기"); await page.waitForTimeout(600);
check(/연결됐어요/.test(await page.locator("#dlgtitle").innerText()), "API 키 비서: 연결 시험 → 완료");
await shot("hosted-done");
await dlgSubmit("일반 채널에 인사 보내기"); await page.waitForTimeout(3500);
check(/Gemini/.test(await page.locator("#msgs").innerText()), "새로 연결한 비서가 대화에서 답함");

// 단톡 · 개인톡
await go("#/rooms");
await page.locator('a[href^="#/rooms/r"]').first().click(); await page.waitForTimeout(700);
await page.fill("#roomtext", "다음 주 운동 계획 세워 줘"); await page.locator("#roomform button").click();
await page.waitForTimeout(5000);
check(/아라\(체험\)/.test(await page.locator("#roommsgs").innerText()), "단톡: 부르지 않은 글은 비서 하나가 맡아 답함");
await shot("room");
await go("#/dm/4");
await page.fill("#dmtext", "안녕! 자기소개 해 줘"); await page.locator("#dmform button").click();
await page.waitForTimeout(5000);
check(/아라예요/.test(await page.locator("#dmmsgs").innerText()), "개인톡: 아라가 답함");

// 친구 · AI 일정 맞추기
await go("#/friends");
check(/지우/.test(await mainText()) && /진행 중인 약속/.test(await mainText()), "친구 목록: 체험 친구와 진행 중인 약속");
await page.locator('#main a[href^="#/friends/"]').first().click(); await page.waitForTimeout(800);
await page.locator('#frmeets [data-do="pick"]').first().click(); await page.waitForTimeout(4200); await page.evaluate(() => window.Atrium.route()); await page.waitForTimeout(800);
check(/확정: /.test(await page.locator("#frmeets").innerText()), "후보 하나 고르기 → 친구가 확정 → 양쪽 일정에 들어감");
await page.fill("#frtext", "주말에 브런치 어때?"); await page.locator("#frform button").click(); await page.waitForTimeout(5200); await page.evaluate(() => window.Atrium.route()); await page.waitForTimeout(800);
check(/빈 시간 알려주기/.test(await page.locator("#frmeets").innerText()) && /지우/.test(await page.locator("#frmsgs").innerText()), "친구 답장 + 친구 AI가 빈 시간을 물어옴");
await page.locator('#frmeets [data-do="share"]').click(); await page.waitForTimeout(900);
check(/후보 중 고르기|겹치는 시간 없음/.test(await page.locator("#frmeets").innerText()), "빈 시간 알려주기 → 둘 다 비는 후보");
await shot("friends");
await page.fill("#frtext", "카드 4111-1111-1111-1111"); await page.locator("#frform button").click(); await page.waitForTimeout(700);
check(/비밀값은 친구에게도/.test(await page.locator("#toasts").innerText()), "친구 방에서도 비밀값은 막힘");
await go("#/schedule"); await page.locator('[data-act="calMode"][data-mode="list"]').click(); await page.waitForTimeout(700); // 새 디자인: 일정 탭 기본은 달력(고른 날만)
check(/저녁 · 지우/.test(await mainText()), "확정한 약속이 일정 탭에 보임");

// 8) 기록
await go("#/settings/audit");
const au = await mainText();
check(/권한 허용/.test(au) && /일정 보기/.test(au), "기록: 권한 허용·거부·열람이 남음");
await shot("audit");

// 소개 페이지 (넓은 화면): 시나리오 버튼 → 휴대폰 화면 이동
const wide = await browser.newPage({ viewport: { width: 1360, height: 900 } });
wide.on("pageerror", e => errs.push("소개 페이지 오류: " + e.message));
await wide.goto(BASE + "/"); await wide.waitForTimeout(1200);
await wide.locator('[data-go="#/inbox"]').click(); await wide.waitForTimeout(2500);
const fr = wide.frame({ url: /app\.html/ });
check(/#\/inbox/.test(await fr.evaluate(() => location.hash)), "소개 페이지: '이 화면 열기'로 휴대폰 화면 이동");
if (SHOTS) await wide.screenshot({ path: `${SHOTS}/00-landing.png` });

console.log(errs.length ? "문제:\n  " + errs.join("\n  ") : "화면 오류·바깥 요청 없음");
await browser.close();
process.exit(fails || errs.length ? 1 : 0);
