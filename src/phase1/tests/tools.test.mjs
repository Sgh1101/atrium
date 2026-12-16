// 2단계: API 키 에이전트의 도구 사용. 권한은 서버가 도구 호출마다 다시 본다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { AgentService, MemoryStore, handleAtrium } from "../index.js";
import { GOOD_KEY, MASTER } from "./helpers.mjs";

// 대본대로 답하는 가짜 LLM. tools 가 실린 요청에만 대본을 쓴다(연결 시험은 그냥 "연결됨").
function scriptedLlm(provider, script) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const say = (text) => provider === "anthropic" ? Response.json({ content: [{ type: "text", text }] }) : Response.json({ choices: [{ message: { role: "assistant", content: text } }] });
    if (!body.tools && calls.length === 1) return say("연결됨");
    const step = script.shift();
    if (!step) return say("끝");
    if (step.text) return say(step.text);
    if (provider === "anthropic") return Response.json({ content: step.calls.map((c, i) => ({ type: "tool_use", id: "tu" + calls.length + i, name: c.name, input: c.args })) });
    return Response.json({ choices: [{ message: { role: "assistant", content: null, tool_calls: step.calls.map((c, i) => ({ id: "c" + calls.length + i, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) } }] });
  };
  return { fetchImpl, calls };
}

function fakeHost() {
  const log = [], audits = [];
  return {
    log, audits,
    listEvents: async (who, { from, to }) => { log.push(["listEvents", from, to]); return { events: [{ day: from, time: "10:00", title: "치과" }] }; },
    addEventDraft: async (who, e) => { log.push(["addEventDraft", e]); if (!/^\d{4}-\d{2}-\d{2}$/.test(e.day)) throw new Error("날짜는 2026-12-05 같은 모양이에요"); return { event: { ...e, status: "draft" } }; },
    moneySummary: async () => { log.push(["moneySummary"]); return { month: { in: 0, out: 12000 } }; },
    addTxnDraft: async (who, t) => { log.push(["addTxnDraft", t]); return { txn: { ...t, status: "draft" } }; },
    readProfile: async () => { log.push(["readProfile"]); return { profile: { name: "주인" } }; },
    audit: async (who, tool, ok, detail) => { audits.push({ tool: tool.name, ok, detail }); },
  };
}

async function setup(provider, script, { host = fakeHost() } = {}) {
  const llm = scriptedLlm(provider, script);
  const svc = new AgentService({ store: new MemoryStore(), env: { ATRIUM_KEY_SECRET: MASTER }, fetchImpl: llm.fetchImpl, host });
  const r = await svc.create({ name: "비서", kind: "api", provider, baseUrl: provider === "anthropic" ? "https://api.anthropic.com/v1" : "https://api.x.ai/v1", model: "m-1", apiKey: GOOD_KEY });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { svc, llm, host, id: r.agent.id };
}

for (const provider of ["openai", "anthropic"]) {
  test(`${provider}: 권한이 꺼져 있으면 도구 자체를 안 보여 줌`, async () => {
    const { svc, llm, id } = await setup(provider, [{ text: "일정은 볼 수 없어요" }]);
    const r = await svc.chat(id, "내일 일정 알려 줘");
    assert.equal(r.ok, true);
    assert.equal(llm.calls.at(-1).tools, undefined, "도구 목록이 실리지 않음");
  });

  test(`${provider}: 켠 권한의 도구만 보이고, 실행 결과를 넘겨 답을 받음`, async () => {
    const { svc, llm, host, id } = await setup(provider, [
      { calls: [{ name: "list_events", args: { from: "2026-12-04", to: "2026-12-04" } }] },
      { text: "내일 10시에 치과가 있어요" },
    ]);
    await svc.setScopes(id, { "schedule.read": true });
    const r = await svc.chat(id, "내일 일정 알려 줘");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.reply, "내일 10시에 치과가 있어요");
    assert.deepEqual(r.used, [{ tool: "list_events", ok: true }]);
    assert.deepEqual(host.log, [["listEvents", "2026-12-04", "2026-12-04"]]);
    const offered = llm.calls[1].tools.map((t) => t.name ?? t.function.name);
    assert.deepEqual(offered, ["list_events"], "켠 권한 것만");
    const follow = JSON.stringify(llm.calls[2].messages);
    assert.ok(follow.includes("치과"), "도구 결과가 다음 요청에 실림");
    assert.ok(!JSON.stringify(llm.calls).includes(MASTER));
  });

  test(`${provider}: 목록에 없는 도구를 부르면 실행 안 함`, async () => {
    const { svc, host, id } = await setup(provider, [
      { calls: [{ name: "read_profile", args: {} }] },
      { text: "못 봐요" },
    ]);
    await svc.setScopes(id, { "schedule.read": true });
    const r = await svc.chat(id, "내 주소 알려 줘");
    assert.deepEqual(r.used, [{ tool: "read_profile", ok: false }]);
    assert.deepEqual(host.log, [], "host 를 부르지 않음");
  });
}

test("대화 중에 권한을 끄면 다음 도구 호출부터 바로 막힘(호출마다 다시 확인)", async () => {
  const host = fakeHost();
  let svcRef, idRef;
  const orig = host.listEvents;
  host.listEvents = async (who, a) => { const out = await orig(who, a); await svcRef.setScopes(idRef, { "schedule.read": false }); return out; };
  const { svc, id } = await setup("openai", [
    { calls: [{ name: "list_events", args: { from: "2026-12-04", to: "2026-12-04" } }] },
    { calls: [{ name: "list_events", args: { from: "2026-12-05", to: "2026-12-05" } }] },
    { text: "됐어요" },
  ], { host });
  svcRef = svc; idRef = id;
  await svc.setScopes(id, { "schedule.read": true });
  const r = await svc.chat(id, "이틀 일정");
  assert.deepEqual(r.used, [{ tool: "list_events", ok: true }, { tool: "list_events", ok: false }]);
  assert.equal(host.log.length, 1);
  assert.equal(host.audits.at(-1).ok, false);
});

test("쓰는 도구는 초안만, 잘못된 인자는 실행 안 함, host 오류는 모델에게 짧게", async () => {
  const { svc, host, id } = await setup("openai", [
    { calls: [{ name: "add_txn_draft", args: { kind: "steal", amount: 1, memo: "x" } }, { name: "add_txn_draft", args: { kind: "out", amount: "12000", memo: "점심", extra: "무시" } }] },
    { calls: [{ name: "add_event_draft", args: { title: "회의", day: "내일" } }] },
    { text: "초안으로 넣었어요. 확인해 주세요" },
  ]);
  await svc.setScopes(id, { "ledger.write": true, "schedule.write": true });
  const r = await svc.chat(id, "점심 12000원 적고 내일 회의 넣어 줘");
  assert.equal(r.ok, true);
  assert.deepEqual(r.used.map((u) => u.ok), [false, true, false]);
  assert.deepEqual(host.log[0], ["addTxnDraft", { kind: "out", amount: 12000, memo: "점심" }], "스키마 밖 키는 버림");
  assert.equal(host.log.length, 2);
});

test("도구를 끝없이 부르면 4바퀴 뒤 멈춤", async () => {
  const loop = Array.from({ length: 10 }, () => ({ calls: [{ name: "money_summary", args: {} }] }));
  const { svc, llm, id } = await setup("openai", loop);
  await svc.setScopes(id, { "ledger.read": true });
  const r = await svc.chat(id, "요약");
  // 마지막 바퀴는 도구 없이 보내서 말로 끝내게 함
  assert.equal(llm.calls.at(-1).tools, undefined);
  assert.equal(r.used.length, 4);
});

test("host 가 없는 서버(1단계 단독)에서는 일정 권한이 여전히 '준비 중'", async () => {
  const svc = new AgentService({ store: new MemoryStore(), env: { ATRIUM_KEY_SECRET: MASTER } });
  const res = await handleAtrium(new Request("https://atrium.test/api/atrium/meta"), { service: svc, isOwner: true });
  const meta = await res.json();
  assert.equal(meta.scopes.find((s) => s.key === "schedule.read").ready, false);
  const withHost = new AgentService({ store: new MemoryStore(), env: { ATRIUM_KEY_SECRET: MASTER }, host: fakeHost() });
  const m2 = await (await handleAtrium(new Request("https://atrium.test/api/atrium/meta"), { service: withHost, isOwner: true })).json();
  assert.equal(m2.scopes.find((s) => s.key === "schedule.read").ready, true);
  assert.equal(m2.scopes.find((s) => s.key === "notify.send").ready, false);
  assert.equal(m2.scopes.find((s) => s.key === "share.write").ready, false);
});
