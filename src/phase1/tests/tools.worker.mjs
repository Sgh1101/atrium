// 합친 서버(2단계): API 키 에이전트가 도구로 클로드2 데이터에 접근. 가짜 LLM 은 127.0.0.1 에 띄운다(HOOK_ALLOW_LOCAL=1, 시험 전용).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startWorker } from "./worker-helpers.mjs";
import { client } from "../../../test/server.mjs";

const store = mkdtempSync(join(tmpdir(), "atrium-tools-"));
const KEY = "sk-test-" + randomBytes(12).toString("hex");
const script = [], seen = [];
let srv, llm;

before(async () => {
  llm = http.createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)).on("end", () => {
      const body = JSON.parse(b); seen.push({ auth: req.headers.authorization, body });
      const reply = (m) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ choices: [{ message: m }] })); };
      if (req.headers.authorization !== "Bearer " + KEY) { res.writeHead(401).end("{}"); return; }
      if (!body.tools) return reply({ role: "assistant", content: script.length && !script[0].calls ? script.shift().text : "연결됨" });
      const step = script.shift() || { text: "끝" };
      if (step.text) return reply({ role: "assistant", content: step.text });
      reply({ role: "assistant", content: null, tool_calls: step.calls.map((c, i) => ({ id: `c${seen.length}_${i}`, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) });
    });
  });
  await new Promise((r) => llm.listen(0, "127.0.0.1", r));
  srv = await startWorker(store, { HOOK_ALLOW_LOCAL: "1", ATRIUM_KEY_SECRET: randomBytes(32).toString("base64url") });
});
after(async () => { await srv?.stop(); llm?.close(); rmSync(store, { recursive: true, force: true }); });

test("도구: 켠 권한만 실제 데이터에 닿고, 쓰기는 초안, 기록이 남음", async () => {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner3", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  assert.ok(r.status < 300, JSON.stringify(r.data));
  const today = (await A.call("/api/events")).data.today;

  r = await A.call("/api/atrium/agents", { method: "POST", body: { name: "비서", kind: "api", provider: "openai", baseUrl: `http://127.0.0.1:${llm.address().port}/v1`, model: "m-1", apiKey: KEY } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.agent.id;

  // 권한 없이: 도구 목록 자체가 안 실림
  script.push({ text: "아직 일정은 못 봐요" });
  r = await A.call(`/api/atrium/agents/${id}/chat`, { method: "POST", body: { text: "오늘 일정?" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(seen.at(-1).body.tools, undefined);

  // 일정 보기 + 초안, 가계부 초안 권한 켬. 내 정보는 꺼 둠
  assert.equal((await A.call(`/api/atrium/agents/${id}/scopes`, { method: "PUT", body: { scopes: { "schedule.read": true, "schedule.write": true, "ledger.write": true } } })).status, 200);
  script.push(
    { calls: [{ name: "list_events", args: { from: today, to: today } }, { name: "read_profile", args: {} }] },
    { calls: [{ name: "add_event_draft", args: { title: "에이전트 회의", day: today, time: "15:00" } }, { name: "add_txn_draft", args: { kind: "out", amount: 8000, memo: "에이전트 점심" } }] },
    { text: "초안 두 개를 넣었어요. 확인해 주세요" },
  );
  r = await A.call(`/api/atrium/agents/${id}/chat`, { method: "POST", body: { text: "오늘 일정 보고 회의랑 점심 적어 줘" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.reply, "초안 두 개를 넣었어요. 확인해 주세요");
  assert.deepEqual(r.data.used, [{ tool: "list_events", ok: true }, { tool: "read_profile", ok: false }, { tool: "add_event_draft", ok: true }, { tool: "add_txn_draft", ok: true }]);
  const offered = seen.find((s) => s.body.tools)?.body.tools.map((t) => t.function.name);
  assert.deepEqual(offered.sort(), ["add_event_draft", "add_txn_draft", "list_events"]);

  // 실제 데이터: 초안으로만 들어감
  const ev = (await A.call("/api/events")).data;
  assert.ok(ev.drafts.some((e) => e.title === "에이전트 회의"), "일정 초안");
  assert.ok(!ev.events.some((e) => e.title === "에이전트 회의"), "확정 목록에는 없음");
  const tx = (await A.call("/api/txns?status=draft")).data;
  assert.ok(JSON.stringify(tx).includes("에이전트 점심"), "장부 초안");
  // 기록
  const audit = JSON.stringify((await A.call("/api/audit?actor=agent")).data);
  assert.ok(audit.includes("list_events") && audit.includes("read_profile"), "허용·거절 둘 다 기록 " + audit.slice(0, 600));
  assert.ok(!JSON.stringify(seen).includes("ATRIUM_KEY_SECRET"));
  // 키 원문은 기록·내보내기에 없음
  assert.ok(!JSON.stringify((await A.call("/api/export")).data).includes(KEY));
});
