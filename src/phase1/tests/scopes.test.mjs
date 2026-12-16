// M5. 권한 스위치: 끄면 403, 전체 전원 끄면 모두 막힘, 아직 없는 기능은 실행되지 않음.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeService, http, GOOD_KEY } from "./helpers.mjs";
import { SCOPE_KEYS } from "../scopes.js";

async function setup() {
  const s = makeService();
  const c = await s.svc.create({ name: "봇", kind: "code" });
  return { ...s, id: c.agent.id, code: c.code, owner: http(s.svc, true), anon: http(s.svc, false) };
}
const asAgent = (code) => ({ "x-entry-code": code });

test("처음엔 chat.reply 만 켜져 있다", async () => {
  const { svc, id } = await setup();
  const a = await svc.get(id);
  for (const k of SCOPE_KEYS) assert.equal(a.scopes[k], k === "chat.reply", k);
});

test("chat.reply 를 끄면 답하기가 403, 다시 켜면 200", async () => {
  const { owner, anon, id, code } = await setup();
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 200);
  const off = await owner("PUT", `/api/atrium/agents/${id}/scopes`, { scopes: { "chat.reply": false } });
  assert.equal(off.status, 200);
  assert.equal(off.json.agent.scopes["chat.reply"], false);
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 403);
  await owner("PUT", `/api/atrium/agents/${id}/scopes`, { "chat.reply": true });
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 200);
});

test("전체 전원·일시정지면 모든 권한이 막힌다", async () => {
  const { owner, anon, id, code } = await setup();
  await owner("PATCH", `/api/atrium/agents/${id}`, { enabled: false });
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 403);
  await owner("PATCH", `/api/atrium/agents/${id}`, { enabled: true, status: "paused" });
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 403);
  await owner("PATCH", `/api/atrium/agents/${id}`, { status: "connected" });
  assert.equal((await anon("POST", "/api/atrium/agent/reply", { text: "네" }, asAgent(code))).status, 200);
});

test("아직 없는 기능: 꺼져 있으면 403, 켜도 501(아직 1단계가 아닙니다)", async () => {
  const { owner, anon, id, code } = await setup();
  for (const k of SCOPE_KEYS.filter((k) => k !== "chat.reply")) {
    const off = await anon("POST", `/api/atrium/agent/use/${k}`, {}, asAgent(code));
    assert.equal(off.status, 403, k);
    await owner("PUT", `/api/atrium/agents/${id}/scopes`, { [k]: true });
    const on = await anon("POST", `/api/atrium/agent/use/${k}`, {}, asAgent(code));
    assert.equal(on.status, 501, k);
    assert.equal(on.json.error, "아직 1단계가 아닙니다");
  }
  assert.equal((await anon("POST", "/api/atrium/agent/use/admin.all", {}, asAgent(code))).status, 400, "없는 권한");
});

test("권한 검사 결과 조회(check)는 서버 판단을 그대로 보여 준다", async () => {
  const { anon, code } = await setup();
  const r = await anon("GET", "/api/atrium/agent/check?scope=ledger.write", undefined, asAgent(code));
  assert.equal(r.json.allowed, false);
  assert.equal(r.json.code, 403);
});

test("화면이 보낸 이상한 값은 무시: 모르는 권한·boolean 아닌 값", async () => {
  const { owner, svc, id } = await setup();
  const r = await owner("PUT", `/api/atrium/agents/${id}/scopes`, { scopes: { "admin.all": true, "ledger.read": "yes" } });
  assert.equal(r.status, 400);
  const a = await svc.get(id);
  assert.equal(a.scopes["ledger.read"], false);
  assert.ok(!("admin.all" in a.scopes));
});

test("API 에이전트도 chat.reply 를 끄면 대화가 막히고 LLM 을 부르지 않는다", async () => {
  const s = makeService();
  const r = await s.svc.create({ name: "지피티", kind: "api", provider: "openai", model: "gpt-test", apiKey: GOOD_KEY });
  await s.svc.setScopes(r.agent.id, { "chat.reply": false });
  const n = s.net.calls.length;
  assert.equal((await s.svc.chat(r.agent.id, "hi")).status, 403);
  assert.equal(s.net.calls.length, n);
});

test("주인 로그인 없이는 관리 API 가 401", async () => {
  const { anon, id } = await setup();
  for (const [m, p] of [["GET", "/api/atrium/agents"], ["POST", "/api/atrium/agents"], ["PUT", `/api/atrium/agents/${id}/scopes`], ["POST", `/api/atrium/agents/${id}/revoke`]]) {
    assert.equal((await anon(m, p, m === "GET" ? undefined : {})).status, 401, p);
  }
});

test("에이전트 코드로는 주인 관리 API 를 못 쓴다", async () => {
  const { anon, code, id } = await setup();
  const r = await anon("PUT", `/api/atrium/agents/${id}/scopes`, { "ledger.write": true }, asAgent(code));
  assert.equal(r.status, 401);
});
