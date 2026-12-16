// 데모 점검: 가짜 서버의 GET 응답이 녹화한 실제 서버 응답과 같은 모양(필드 이름)인지 비교한다.
// 실행: node demo/build.mjs && (demo/dist 를 정적 서버로 띄우고) node demo/check-shapes.mjs http://localhost:5050
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let pw; try { pw = require("playwright"); } catch { pw = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:5050";
{ const h = new URL(BASE).hostname; if (!["localhost", "127.0.0.1", "[::1]"].includes(h) && process.env.DEMO_ALLOW_REMOTE !== "1") { console.error(`내 컴퓨터 주소(localhost·127.0.0.1)만 돼요. 받은 주소: ${h} (정말 바깥 데모 주소면 DEMO_ALLOW_REMOTE=1)`); process.exit(2); } } /* [클로드1] 점검 #54: 실서버로 요청을 실수로 보내지 않게 */
const FIX = JSON.parse(fs.readFileSync(new URL("./fixtures.json", import.meta.url)));

/** 모양: 객체는 키 목록, 배열은 첫 항목의 모양 (값은 비교하지 않음) */
function diff(real, mine, path = "", out = []) {
  if (Array.isArray(real)) { if (real.length && Array.isArray(mine) && mine.length) diff(real[0], mine[0], path + "[0]", out); else if (!Array.isArray(mine)) out.push(`${path}: 배열이어야 함`); return out; }
  if (real && typeof real === "object") {
    if (!mine || typeof mine !== "object") { out.push(`${path}: 객체여야 함`); return out; }
    for (const k of Object.keys(real)) { if (!(k in mine)) out.push(`${path}.${k} 없음`); else diff(real[k], mine[k], `${path}.${k}`, out); }
  }
  return out;
}
const browser = await pw.chromium.launch();
const page = await browser.newPage();
await page.goto(BASE + "/app.html");
await page.evaluate(() => { localStorage.clear(); });
await page.reload();
await page.click("#demo-login"); await page.waitForSelector("#app:not([hidden])");
let bad = 0;
const SKIP = new Set(["/api/auth/sessions", "/api/events?from=2000-01-01&to=2100-12-31"]); // 녹화 때 오류 응답
for (const [p, real] of Object.entries({ ...FIX.get, ...FIX.extra })) {
  if (!p.startsWith("/api/") || SKIP.has(p) || real?.error) continue;
  const mine = await page.evaluate(async (u) => (await fetch(u, { headers: { "x-requested-with": "atrium" } })).json(), p);
  const d = diff(real, mine);
  if (d.length) { bad++; console.log(`✗ ${p}\n   ${d.slice(0, 8).join("\n   ")}`); }
}
console.log(bad ? `모양이 다른 응답 ${bad}개` : "모든 GET 응답 모양이 녹화와 같아요");
await browser.close();
process.exit(bad ? 1 : 0);
