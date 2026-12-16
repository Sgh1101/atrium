// M2. 고정 입장 코드: 기존 허브 멤버 코드로 들어오기, 바꾸기·회수 후 옛 코드 거절, 원문 저장 안 함.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeService, dumpStore, http } from "./helpers.mjs";

const LEGACY = { grokbot: "GROK-legacy-code-abcdef", cheese: "CHEESE-legacy-code-123456", short: "tooshort" };

test("기존 허브 멤버(AGENT_CODES)를 가져와 같은 코드로 들어온다", async () => {
  const { svc, store } = makeService({ env: { AGENT_CODES: JSON.stringify(LEGACY) } });
  const made = await svc.importLegacy();
  assert.equal(made.length, 2, "12자 미만 코드는 가져오지 않음");
  const g = await svc.identify(LEGACY.grokbot);
  assert.equal(g.name, "그록봇");
  assert.equal(g.status, "connected");
  assert.deepEqual(Object.entries(g.scopes).filter(([, v]) => v).map(([k]) => k), ["chat.reply"], "처음엔 chat.reply 만");
  assert.equal(await svc.identify("GROK-legacy-code-abcdeX"), null);
  // 다시 가져와도 중복 생성 없음
  assert.equal((await svc.importLegacy()).length, 0);
  const dump = await dumpStore(store);
  assert.ok(!dump.includes(LEGACY.grokbot) && !dump.includes(LEGACY.cheese), "코드 원문이 저장소에 없음");
});

test("코드 바꾸기 후 옛 코드는 거절, 새 코드는 통과", async () => {
  const { svc, store } = makeService({ env: { AGENT_CODES: JSON.stringify(LEGACY) } });
  await svc.importLegacy();
  const g = await svc.identify(LEGACY.grokbot);
  const r = await svc.rotateCode(g.id);
  assert.equal(r.ok, true);
  assert.equal(await svc.identify(LEGACY.grokbot), null, "옛 코드 거절");
  assert.equal((await svc.identify(r.code)).id, g.id);
  // 환경변수에 옛 코드가 남아 있어도 다시 가져오지 않음
  await svc.importLegacy();
  assert.equal(await svc.identify(LEGACY.grokbot), null);
  assert.ok(!(await dumpStore(store)).includes(r.code), "새 코드 원문도 저장 안 함");
});

test("회수하면 코드로 못 들어오고 이후 조회에 코드가 없다", async () => {
  const { svc } = makeService();
  const c = await svc.create({ name: "테스트봇", kind: "code" });
  assert.equal(c.status, 201);
  assert.ok(c.code.length >= 20);
  assert.ok(await svc.identify(c.code));
  const r = await svc.revoke(c.agent.id);
  assert.equal(r.agent.status, "revoked");
  assert.equal(r.agent.hasCode, false);
  assert.equal(await svc.identify(c.code), null);
  const list = JSON.stringify(await svc.list());
  assert.ok(!list.includes(c.code));
  assert.equal((await svc.rotateCode(c.agent.id)).status, 409, "끊긴 에이전트는 코드 재발급 불가");
});

test("pepper 를 쓰면 해시가 달라도 같은 코드로 들어온다", async () => {
  const { svc } = makeService({ env: { ATRIUM_CODE_PEPPER: "pepper-value-xyz" } });
  const c = await svc.create({ name: "봇", kind: "code" });
  assert.equal((await svc.identify(c.code)).id, c.agent.id);
});

test("API: 에이전트는 X-Entry-Code 로 들어오고, 틀린 코드는 401", async () => {
  const { svc } = makeService();
  const c = await svc.create({ name: "봇", kind: "code" });
  const call = http(svc, false);
  const ok = await call("GET", "/api/atrium/agent/me", undefined, { "x-entry-code": c.code });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.agent.name, "봇");
  assert.ok(!ok.text.includes(c.code));
  const bad = await call("GET", "/api/atrium/agent/me", undefined, { "x-entry-code": "wrong-code-wrong-code" });
  assert.equal(bad.status, 401);
});
