// M4. API 키 연결: 시험 요청 후 바로 chat.reply 대화, 잘못된 키·사설 주소 거절, 키 원문 재조회 없음, 끊으면 호출 불가.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeService, dumpStore, http, GOOD_KEY, XAI_KEY } from "./helpers.mjs";

const OPENAI = { name: "지피티", kind: "api", provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-test", apiKey: GOOD_KEY };

test("올바른 키면 연결되고 바로 한 마디 주고받는다", async () => {
  const { svc, net } = makeService();
  const r = await svc.create(OPENAI);
  assert.equal(r.status, 201);
  assert.equal(r.agent.status, "connected");
  assert.equal(r.agent.api.keyLast4, GOOD_KEY.slice(-4));
  assert.equal(net.calls.length, 1, "시험 요청 1번");
  const chat = await svc.chat(r.agent.id, "안녕");
  assert.equal(chat.ok, true);
  assert.equal(chat.reply, "안녕하세요");
  const sent = net.calls.at(-1);
  assert.equal(sent.headers.authorization, "Bearer " + GOOD_KEY);
  const sys = sent.body.messages[0].content;
  assert.ok(sys.includes("답하기"));
  assert.ok(!sys.includes("가계부 적기:"), "꺼진 권한은 모델에 설명하지 않음");
  assert.ok(!("tools" in sent.body), "도구를 주지 않음");
  const hist = await svc.history(r.agent.id);
  assert.deepEqual(hist.map((m) => m.role), ["owner", "agent"]);
});

test("그록(xAI) 같은 OpenAI 호환 주소, Anthropic 형식도 된다", async () => {
  const { svc, net } = makeService();
  const x = await svc.create({ name: "그록", kind: "api", provider: "openai", baseUrl: "https://api.x.ai/v1", model: "grok-test", apiKey: XAI_KEY });
  assert.equal(x.status, 201);
  assert.ok(net.calls[0].url.startsWith("https://api.x.ai/v1/chat/completions"));
  const a = await svc.create({ name: "클로드", kind: "api", provider: "anthropic", model: "claude-test", apiKey: GOOD_KEY });
  assert.equal(a.status, 201);
  const last = net.calls.at(-1);
  assert.equal(last.url, "https://api.anthropic.com/v1/messages");
  assert.equal(last.headers["x-api-key"], GOOD_KEY);
  assert.equal((await svc.chat(a.agent.id, "hi")).reply, "안녕하세요");
});

test("잘못된 키·http·사설 주소는 거절, 에이전트가 생기지 않음", async () => {
  const { svc, net } = makeService();
  const bad = await svc.create({ ...OPENAI, apiKey: "sk-wrong-key-000000000000" });
  assert.equal(bad.status, 400);
  assert.ok(!bad.error.includes("sk-wrong"), "오류에 키가 실리지 않음");
  for (const baseUrl of ["http://api.openai.com/v1", "https://10.1.1.1/v1", "https://localhost:8080/v1"]) {
    const r = await svc.create({ ...OPENAI, baseUrl });
    assert.equal(r.status, 400, baseUrl);
  }
  assert.equal(net.calls.length, 1, "사설 주소에는 요청 자체를 보내지 않음");
  assert.equal((await svc.list()).length, 0);
});

test("키 원문은 목록·상세·저장소·HTTP 응답 어디에도 없다", async () => {
  const { svc, store } = makeService();
  const call = http(svc, true);
  const r = await call("POST", "/api/atrium/agents", OPENAI);
  assert.equal(r.status, 201);
  assert.ok(!r.text.includes(GOOD_KEY));
  const id = r.json.agent.id;
  for (const path of ["/api/atrium/agents", `/api/atrium/agents/${id}`]) {
    const g = await call("GET", path);
    assert.ok(!g.text.includes(GOOD_KEY), path);
  }
  assert.ok(!(await dumpStore(store)).includes(GOOD_KEY));
});

test("키 바꾸기: 시험 통과해야 바뀌고, 실패하면 옛 키 유지", async () => {
  const { svc } = makeService();
  const r = await svc.create(OPENAI);
  const bad = await svc.setApiKey(r.agent.id, { apiKey: "sk-wrong-key-000000000000" });
  assert.equal(bad.status, 400);
  assert.equal((await svc.chat(r.agent.id, "아직 돼?")).ok, true);
  const ok = await svc.setApiKey(r.agent.id, { apiKey: XAI_KEY, baseUrl: "https://api.x.ai/v1", model: "grok-2" });
  assert.equal(ok.ok, true);
  assert.equal(ok.agent.api.keyLast4, XAI_KEY.slice(-4));
});

test("연결을 끊으면 더 이상 호출되지 않는다", async () => {
  const { svc, net, store } = makeService();
  const r = await svc.create(OPENAI);
  await svc.revoke(r.agent.id);
  const before = net.calls.length;
  const c = await svc.chat(r.agent.id, "안녕");
  assert.equal(c.ok, false);
  assert.equal(c.status, 403);
  assert.equal(net.calls.length, before, "LLM 호출 없음");
  assert.equal(await store.get(`secret:${r.agent.id}:apikey`), undefined, "암호문도 지움");
  assert.equal((await svc.setApiKey(r.agent.id, { apiKey: GOOD_KEY })).status, 409);
});

test("ATRIUM_KEY_SECRET 이 없으면 API 연결을 저장하지 않는다", async () => {
  const { svc } = makeService({ env: { ATRIUM_KEY_SECRET: "" } });
  const r = await svc.create(OPENAI);
  assert.equal(r.status, 500);
  assert.equal((await svc.list()).length, 0);
});
