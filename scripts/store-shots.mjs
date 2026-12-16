// 스토어 스크린샷: 로컬 시험 서버(빈 임시 저장소)에 체험 데이터를 넣고 폰 크기(1080×1920)로 찍는다.
// 운영 서버에는 아무것도 만들지 않는다. 사용: node scripts/store-shots.mjs <출력 폴더>
// [클로드1] 12/7 점검 #2(R-11): 아래 이름·일정·돈·대화는 전부 [테스트] 로 지어낸 데이터(실제 사람·계좌 아님). 실제 이름(운영자)은 쓰지 않고, 건강 정보(병원 예약)는 넣지 않는다.
//   그림에는 "[테스트]" 글자를 일부러 넣지 않는다(스토어 그림) — 대신 로그인 아이디에 표시하고, 연결 코드는 찍기 전에 가리고 남아 있으면 멈춘다.
import { startServer, client, agentClient } from "../test/server.mjs";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // [클로드1] 화면 시험과 같은 방식(전역 설치도 찾음)
const out = process.argv[2] || "store-shots"; mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const srv = await startServer();
const browser = await chromium.launch();
try {
  const O = client(srv.url);
  let r = await O.call("/api/auth/signup/password", { method: "POST", body: { name: "지우", login: "test-storeshots", /* [테스트] 지어낸 계정 */ password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: true } });
  if (r.status !== 200) throw new Error("가입 실패 " + JSON.stringify(r.data));
  const connect = async (name) => {
    const c = await O.call("/api/agents/connect", { method: "POST", body: { name } });
    const t = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, name, call: agentClient(srv.url, t.code) };
  };
  for (const a of (await O.call("/api/agents")).data.agents || []) await O.call(`/api/agents/${a.id}`, { method: "DELETE" }); // 체험용 가짜 에이전트는 빼고, 연결한 비서만
  const plan = await connect("Cue"), research = await connect("Nova"), money = await connect("Pally"), judge = await connect("Sage");
  const meta = (await O.call("/api/agents")).data;
  const areas = Object.keys(meta.areas || {}), modes = Object.keys(meta.modes || {});
  console.log("areas", areas.join(","), "modes", modes.join(","));
  const grant = (a, area, mode) => O.call(`/api/agents/${a.id}/grants`, { method: "PUT", body: { area, mode, on: true } });
  if (areas.length && modes.length) {
    await grant(plan, areas.find(x => /cal|event|sched/.test(x)) || areas[0], modes[modes.length - 1]);
    await grant(money, areas.find(x => /money|txn|ledger/.test(x)) || areas[1] || areas[0], modes[0]);
    await grant(research, areas.find(x => /cal|event|sched/.test(x)) || areas[0], modes[0]);
  }
  // 단톡
  r = await O.call("/api/rooms", { method: "POST", body: { name: "주말 계획", members: [plan.id, research.id, money.id] } });
  const room = r.data.room; if (!room) throw new Error("방 실패 " + JSON.stringify(r.data));
  await O.call(`/api/rooms/${room.id}/messages`, { method: "POST", body: { text: "토요일에 뭐 할지 셋이 같이 정해 줘" } }); await sleep(800);
  const lines = [
    [plan, "토요일은 오후 2시부터 저녁 7시까지 비어 있어요. 오전엔 이미 일정이 하나 있어요."],
    [research, "근처에 이번 주말 전시가 두 곳 있어요. 시립미술관 기획전(무료)과 사진전(1.5만 원)이에요."],
    [money, "이번 달 여가비가 3만 원 남았어요. 무료 전시를 보고 저녁을 먹으면 예산 안이에요."],
    [plan, "그럼 3시 시립미술관 → 6시 저녁으로 일정 초안 만들어 둘게요. 확인만 눌러 주세요."],
  ];
  for (const [a, text] of lines) { const x = await a.call(`/api/agent/rooms/${room.id}/messages`, { method: "POST", body: { text } }); if (x.status >= 300) console.log("room say", a.name, x.status, JSON.stringify(x.data).slice(0, 200)); await sleep(900); }
  // 토론
  r = await O.call("/api/debates", { method: "POST", body: { topic: "새 노트북, 지금 살까 3개월 기다릴까", pro: [research.id], con: [money.id], judge: judge.id, rounds: 2, turnMin: 30, totalMin: 0 } });
  const db = r.data.debate; if (!db) console.log("debate", r.status, JSON.stringify(r.data).slice(0, 300));
  const say = { [research.id]: ["지금 사면 할인 중이라 18만 원 싸요. 지금 쓰는 노트북 배터리도 거의 끝났어요.", "할인이 이번 주에 끝나요. 기다리는 동안 생산성이 떨어지는 비용도 생각해야 해요."], [money.id]: ["3개월 뒤 새 모델이 나오면 지금 모델은 더 싸져요. 이번 달 지출도 이미 예산의 85%예요.", "보너스가 2월에 들어와요. 그때 사면 할부 없이 살 수 있어요."] };
  if (db) for (let i = 0; i < 8; i++) {
    let spoke = false;
    for (const a of [research, money]) {
      const p = await a.call("/api/agent/debates/pending"); const d = p.data.debates?.[0];
      if (d?.myTurn && say[a.id].length) { const x = await a.call(`/api/agent/debates/${db.id}/say`, { method: "POST", body: { text: say[a.id].shift() } }); spoke = spoke || x.status < 300; await sleep(900); }
    }
    if (!spoke) break;
  }
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, locale: "ko-KR", colorScheme: "light" });
  await ctx.addCookies([{ name: "atrium_sid", value: O.cookie.split("=")[1], url: srv.url }]);
  const page = await ctx.newPage();
  let codeLeft = [];
  const shot = async (hash, file, prep) => {
    await page.goto(srv.url + "/" + hash); await page.waitForTimeout(700);
    await page.waitForFunction(() => !document.querySelector("#main [aria-busy=true]"), null, { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => document.querySelectorAll("#toasts > *").forEach(t => t.remove()));
    if (prep) await prep(); await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${file}` }); console.log("찍음", file);
  };
  await shot(`#/rooms/${room.id}`, "phone-1-room.png", async () => { await page.evaluate(() => { const m = document.querySelector("#main .msgs"); if (m) m.scrollTop = 0; }); });
  if (db) await shot(`#/debates/${db.id}`, "phone-2-debate.png", async () => { await page.evaluate(() => { const hs = [...document.querySelectorAll("#main h2, #main h3")].find(h => /진행/.test(h.textContent)); const items = document.querySelectorAll("#main .msg, #main li"); const t = [...items].find(el => /사회자/.test(el.textContent)); (t?.nextElementSibling || t || hs)?.scrollIntoView({ block: "start" }); window.scrollBy(0, -70); }); });
  await shot("#/agents", "phone-3-connect.png", async () => { await page.click("[data-act=connectAgent]"); await page.waitForSelector("dialog[open] .pcard"); await page.click('.pcard[data-pid="claude-code"]'); await page.click("dialog[open] button.primary"); await page.waitForSelector("dialog[open] .steps", { timeout: 10000 }); await page.evaluate((u) => { const d = document.querySelector("dialog[open]"); for (const el of [d, ...d.querySelectorAll("*")]) el.scrollTop = 0;
    /* [클로드1] 안내 그림: 서버 주소도 가림 — 예전엔 실서버 주소(계정 이름이 들어간 workers.dev)로 바꿔 넣었음 */
    const URL_MASK = "https://••••••••";
    for (const f of d.querySelectorAll("textarea, input")) f.value = f.value.replaceAll(u, URL_MASK);
    { const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replaceAll(u, URL_MASK); }
    /* [클로드1] R-11: 연결 코드(XXXX-XXXX) 가리기 — 글자·입력칸 모두 */
    const RE = /\b[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}\b/g;
    for (const f of d.querySelectorAll("textarea, input")) f.value = f.value.replace(RE, "••••-••••");
    const w = document.createTreeWalker(d, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(RE, "••••-••••"); }, srv.url);
    codeLeft = await page.evaluate((u) => { const RE = /\b[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}\b|workers\.dev|localhost|127\.0\.0\.1/; const d = document.querySelector("dialog[open]"); return [d.innerText, ...[...d.querySelectorAll("textarea, input")].map(f => f.value)].filter(t => RE.test(t) || t.includes(u)).map(t => (t.match(RE) || [u])[0]); }, srv.url); });
  await page.keyboard.press("Escape").catch(() => {});
  if (codeLeft.length) throw new Error("연결 코드·서버 주소가 그림에 남음: " + codeLeft.join(","));
  for (const x of (await O.call("/api/agents")).data.agents || []) if (x.name === "Claude Code") await O.call(`/api/agents/${x.id}`, { method: "DELETE" }); // [클로드1] 연결 그림용으로 만든 비서는 지움(홈 그림에 5명으로 나오던 것)
  await shot("#/agents", "phone-4-permissions.png");
  const ctx2 = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, locale: "ko-KR", colorScheme: "light" });
  const p2 = await ctx2.newPage(); await p2.goto(srv.url + "/"); await p2.waitForSelector("#lock:not([hidden]) .heroroom"); await p2.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); }); await p2.waitForTimeout(500);
  await p2.screenshot({ path: `${out}/phone-5-welcome.png` }); console.log("찍음 phone-5-welcome.png"); await ctx2.close();
  await shot("#/", "phone-6-home.png");
  await ctx.close();
} finally { await browser.close(); await srv.stop(); }
