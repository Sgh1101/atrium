// 화면 훑기: 더보기·설정에 붙은 기존 허브 기능 화면을 모두 열어 오류(오류 화면·스크립트 오류·CSP 위반)가 없는지 본다
import { startServer } from "./server.mjs";
import { createRequire } from "node:module";
let chromium; try { ({ chromium } = await import("playwright")); } catch { try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { console.log("Playwright 없음: 건너뜀"); process.exit(0); } } // 전역 설치(require 만 찾음)도 쓴다
const srv = await startServer();
const browser = await chromium.launch();
let pass = 0, fail = 0;
const check = (n, ok, x = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${n}${ok ? "" : "  ← " + String(x).slice(0, 300)}`); };
try {
  for (const vp of [{ width: 1200, height: 900 }, { width: 360, height: 760 }]) {
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", e => errs.push("pageerror " + e.message));
    page.on("console", m => { if (m.type() === "error") errs.push("console " + m.text()); });
    const login = "smoke" + vp.width;
    const r = await page.request.post(srv.url + "/api/auth/signup/password", { headers: { "x-requested-with": "atrium" }, data: { name: "주인", login, password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: true } });
    check(`${vp.width}: 가입`, r.ok(), await r.text());
    await page.goto(srv.url + "/#/more"); await page.waitForSelector("#main .rowbtn, #main .empty", { timeout: 15000 });
    const more = await page.$$eval("#main a.rowbtn", as => as.map(a => a.getAttribute("href")));
    await page.goto(srv.url + "/#/settings"); await page.waitForSelector("#main .rowbtn", { timeout: 15000 });
    const sets = await page.$$eval("#main a.rowbtn", as => as.map(a => a.getAttribute("href")));
    const routes = [...new Set([...more, ...sets.filter(h => h.startsWith("#/"))])];
    check(`${vp.width}: 더보기 항목 ${more.length}개`, more.length >= 8, more.join(" "));
    for (const h of routes) {
      errs.length = 0;
      await page.goto(srv.url + "/" + h); await page.waitForTimeout(150);
      await page.waitForFunction(() => !document.querySelector("#main [aria-busy=true]"), null, { timeout: 15000 }).catch(() => {});
      const bad = await page.$("#main .errorstate");
      const msg = bad ? await bad.innerText() : "";
      check(`${vp.width}: ${h} 열림`, !bad && !errs.length, msg + " " + errs.join(" | "));
    }
    if (vp.width === 360) { const w = await page.evaluate(() => document.documentElement.scrollWidth); check("360: 가로 스크롤 없음", w <= 360, w); }
    await ctx.close();
  }
} finally { await browser.close(); await srv.stop(); }
console.log(`\n화면 훑기: ${pass} 통과 · ${fail} 실패`);
process.exit(fail ? 1 : 0);
