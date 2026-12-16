// 데모용 체험 데이터 녹화: 로컬 서버(npm run dev)에 체험 데이터로 가입하고, 화면마다 부르는 GET 응답을 demo/fixtures.json 에 저장한다.
// 실행: (다른 터미널) npm run dev  →  node demo/record.mjs [http://localhost:8787]
// 필요한 것: playwright (전역 설치 또는 npm i -D playwright). 가입·조회만 하고 다른 쓰기는 하지 않는다.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let pw; try { pw = require("playwright"); } catch { pw = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright"); }
const BASE = process.argv[2] || "http://localhost:8787";
{ const h = new URL(BASE).hostname; if (!["localhost", "127.0.0.1", "[::1]"].includes(h)) { console.error(`내 컴퓨터 주소(localhost·127.0.0.1)만 돼요. 받은 주소: ${h}`); process.exit(2); } } /* [클로드1] 점검 #54: 실서버로 가입·친구·메시지 같은 쓰기 요청을 보내지 않게 */
const OUT = new URL("./fixtures.json", import.meta.url);

const browser = await pw.chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 420, height: 860 } })).newPage();
const got = new Map(); // "GET /api/..." → 응답 (마지막 것)
page.on("response", async (r) => {
  const u = new URL(r.url());
  if (!u.pathname.startsWith("/api/") || r.request().method() !== "GET" || r.status() !== 200) return;
  try { got.set(u.pathname + u.search, await r.json()); } catch {}
});
const get = (path) => page.evaluate(async (p) => (await fetch(p, { headers: { "x-requested-with": "atrium" } })).json(), path);

await page.goto(BASE);
const signup = await page.evaluate(async () => (await fetch("/api/auth/signup/password", { method: "POST", headers: { "x-requested-with": "atrium", "content-type": "application/json" },
  body: JSON.stringify({ name: "체험 사용자", login: "rec" + Date.now().toString(36), password: "atrium-demo-1234", consent: { terms: true, privacy: true, age14: true }, demo: true }) })).json());
if (!signup.ok) throw new Error("가입 실패: " + JSON.stringify(signup));
await page.reload(); await page.waitForSelector("#app:not([hidden])");

const extra = {};
// 친구(두 계정 사이) 응답 모양도 녹화: 두 번째 계정을 만들어 친구를 맺고 글·일정 맞추기를 한 번 해 둔다
const post = (p, body, method = "POST") => page.evaluate(async ([p, body, method]) => (await fetch(p, { method, headers: { "x-requested-with": "atrium", "content-type": "application/json" }, body: JSON.stringify(body || {}) })).json(), [p, body, method]);
{
  const code = await post("/api/friends/code");
  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage(); await p2.goto(BASE);
  const call = (p, body) => p2.evaluate(async ([p, body]) => (await fetch(p, { method: "POST", headers: { "x-requested-with": "atrium", "content-type": "application/json" }, body: JSON.stringify(body || {}) })).json(), [p, body]);
  const s2 = await call("/api/auth/signup/password", { name: "지우", login: "rf" + Date.now().toString(36), password: "atrium-demo-1234", consent: { terms: true, privacy: true, age14: true } });
  if (!s2.ok) throw new Error("두 번째 가입 실패: " + JSON.stringify(s2));
  const acc = await call("/api/friends/accept", { code: code.code });
  if (!acc.friend) throw new Error("친구 맺기 실패: " + JSON.stringify(acc));
  await call(`/api/friends/${acc.friend.uid}/messages`, { text: "이번 주에 밥 한번 먹자!" });
  const me = (await get("/api/friends")).friends[0];
  await post(`/api/friends/${me.uid}/messages`, { text: "좋아! 언제 돼?" });
  await post(`/api/friends/${me.uid}/meet`, { title: "저녁", minutes: 60, days: 7, from: "18:00", to: "21:00" });
  await call(`/api/meets/${(await p2.evaluate(async () => (await (await fetch("/api/friends", { headers: { "x-requested-with": "atrium" } })).json()).meets[0].pid))}/share`);
  extra.__friendUid = me.uid;
  await ctx2.close();
}

const visit = async (h) => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForTimeout(700); };
for (const h of ["#/", "#/chat", "#/agents", "#/tasks", "#/schedule", "#/money", "#/inbox", "#/more", "#/settings", "#/settings/account", "#/settings/sharing", "#/settings/audit",
  "#/settings/personal", "#/settings/display", "#/settings/legacy", "#/settings/connections", "#/settings/push", "#/settings/google", "#/vault-links", "#/devices", "#/agent-status",
  "#/agent-docs", "#/notice", "#/approvals", "#/debates", "#/dm", "#/history", "#/rooms", "#/agents/1", "#/agents/4", "#/rooms/approval", "#/friends", `#/friends/${extra.__friendUid}`]) await visit(h);

for (const p of ["/api/auth/session", "/api/events?from=2000-01-01&to=2100-12-31", "/api/txns?from=2000-01-01&to=2100-12-31", "/api/atrium/hosted/presets", "/api/approvals",
  "/api/approvals?pending=1", "/api/auth/sessions", "/api/auth/account", "/api/export", "/api/legacy/places"]) extra[p] = await get(p);

const fixtures = { recordedAt: Date.now(), get: Object.fromEntries(got), extra };
fs.writeFileSync(OUT, JSON.stringify(fixtures));
console.log(`저장: ${OUT.pathname} (GET ${got.size}개 + 추가 ${Object.keys(extra).length}개)`);
await browser.close();
