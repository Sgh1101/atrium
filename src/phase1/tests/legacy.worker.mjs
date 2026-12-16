// 합친 서버: 기존 허브 입장 코드 가져오기 · 초기화 때 1단계 데이터 지우기 · 내보내기에 포함.
//   cd src/phase1 && npm run test:worker
// ATRIUM_LEGACY_USER 는 가입한 뒤에야 알 수 있어서, 같은 저장소로 서버를 한 번 더 띄운다(쿠키 세션은 그대로 남음).
// 시험용 입장 코드는 실행할 때마다 새로 만든다(진짜 코드 아님).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startWorker } from "./worker-helpers.mjs";
import { client } from "../../../test/server.mjs";

const store = mkdtempSync(join(tmpdir(), "atrium-legacy-"));
let current = null;
async function start(vars = {}) { current = await startWorker(store, vars); return current.url; }
async function stop() { if (current) { const c = current; current = null; await c.stop(); } }
after(async () => { await stop(); rmSync(store, { recursive: true, force: true }); });

test("기존 허브 코드 가져오기 → 그 코드로 에이전트 길 사용, 다시 가져와도 중복 없음, 초기화·내보내기", async () => {
  let base = await start();
  const A = client(base);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner2", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.data));
  const uid = (await A.call("/api/auth/session")).data.user.id;
  assert.ok(uid);
  // 이 사용자로 정하지 않았으면 가져오기 거절
  assert.equal((await A.call("/api/legacy/import", { method: "POST", body: {} })).status, 403);
  await stop();

  const code = "legacy-" + randomBytes(12).toString("hex");
  base = await start({ ATRIUM_LEGACY_USER: uid, AGENT_CODES: JSON.stringify({ grokbot: code, cue: "short" }) });
  const B = client(base); B.cookie = A.cookie;

  r = await B.call("/api/legacy/import", { method: "POST", body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.imported, ["그록봇"], "짧은 코드는 건너뜀");
  r = await B.call("/api/legacy/import", { method: "POST", body: {} });
  assert.deepEqual(r.data.imported, [], "두 번째는 중복 없음");
  assert.deepEqual(r.data.skipped, ["grokbot"]);

  const ag = (await B.call("/api/agents")).data.agents.find((a) => a.name === "그록봇");
  assert.ok(ag, "클로드2 에이전트 목록에 보임");
  assert.ok(!JSON.stringify(await B.call("/api/export")).includes(code), "내보내기에 코드 원문 없음");

  // 기존 봇처럼 X-Entry-Code 로 짧은 길 사용
  const me = await fetch(base + "/api/me", { headers: { "x-entry-code": code } });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).name, "그록봇");
  assert.equal((await fetch(base + "/api/me", { headers: { "x-entry-code": "legacy-wrong-code-123" } })).status, 401);

  // 1단계 데이터: 내보내기에 들어가고, 초기화하면 지워짐
  r = await B.call("/api/atrium/agents", { method: "POST", body: { name: "코드봇", kind: "code" } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ex = (await B.call("/api/export")).data;
  assert.equal(ex.apiAgents.length, 1);
  assert.ok(ex.apiChats);
  assert.ok(!JSON.stringify(ex).includes(r.data.code || "@@none@@"), "1단계 코드 원문 없음");
  assert.equal((await B.call("/api/reset", { method: "POST", body: { confirm: "초기화", demo: false } })).status, 200);
  assert.deepEqual((await B.call("/api/atrium/agents")).data.agents, []);
});
