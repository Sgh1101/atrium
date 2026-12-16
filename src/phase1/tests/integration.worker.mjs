// 합친 서버(클로드2 워커 + 1단계 /api/atrium/*)를 wrangler dev 로 띄워 연결을 확인한다.
//   cd src/phase1 && npm run test:worker   (저장소 루트에서 npm install 뒤. 끝나고 wrangler 자식이 남아서 --test-force-exit)
// 클로드2 시험 서버(test/server.mjs)를 그대로 쓴다. API 키 저장은 단위 시험(api-key.test.mjs)이 맡고, 여기서는 연결·권한만.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, client } from "../../../test/server.mjs";

const consent = { terms: true, privacy: true, age14: true };
let srv, base;
before(async () => { srv = await startServer(); base = srv.url; });
after(async () => { await srv.stop(); });

test("합친 서버: /api/atrium/* 는 로그인한 사람만, 사람마다 따로", async () => {
  const A = client(base);
  assert.equal((await A.call("/api/atrium/meta")).status, 401, "로그인 전에는 401");
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent } });
  assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.data));

  r = await A.call("/api/atrium/meta");
  assert.equal(r.status, 200);
  assert.ok(r.data.presets.some((p) => p.id === "xai"), "OpenAI 호환(그록) 프리셋");
  // 2단계: 합친 서버에는 데이터 쪽(host)이 있어서 일정·가계부·내 정보 권한이 열림. 알림·공유 바꾸기는 아직.
  const ready = Object.fromEntries(r.data.scopes.map((x) => [x.key, x.ready]));
  assert.deepEqual(ready, { "chat.reply": true, "schedule.read": true, "schedule.write": true, "ledger.read": true, "ledger.write": true, "notify.send": false, "share.read": true, "share.write": false });
  r = await A.call("/api/atrium/agents");
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.agents, []);

  // CSRF: 앱 화면 헤더 없이 바꾸는 요청은 막힘
  r = await A.call("/api/atrium/agents", { method: "POST", body: { name: "x", kind: "code" }, csrf: false });
  assert.equal(r.status, 403);

  // 사설 주소 API 는 저장 전에 거절, 오류에 키 원문 없음
  const key = "sk-" + "t".repeat(30);
  r = await A.call("/api/atrium/agents", { method: "POST", body: { name: "로컬", kind: "api", provider: "openai", baseUrl: "https://10.0.0.1/v1", model: "m", apiKey: key } });
  assert.equal(r.status, 400, JSON.stringify(r.data));
  assert.ok(!JSON.stringify(r.data).includes(key));
  assert.equal((await A.call("/api/atrium/agents")).data.agents.length, 0, "실패하면 아무것도 안 남음");

  // 코드 에이전트 만들기 → 사람 화면에는 해시만, 코드는 한 번만
  r = await A.call("/api/atrium/agents", { method: "POST", body: { name: "시험봇", kind: "code" } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.agent.id;
  assert.match(id, /^a[0-9a-f]{12}$/);
  r = await A.call(`/api/atrium/agents/${id}`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.entries(r.data.agent.scopes).filter(([, v]) => v).map(([k]) => k), ["chat.reply"], "처음엔 chat.reply 만");

  // 클로드2 쪽 기존 API 는 그대로
  assert.equal((await A.call("/api/agents")).status, 200);

  // 다른 사람: 내 에이전트가 안 보임
  const B = client(base);
  r = await B.call("/api/auth/signup/password", { method: "POST", body: { name: "남", login: "other1", password: "correct-horse-9", consent } });
  if (r.status === 200 || r.status === 201) {
    assert.deepEqual((await B.call("/api/atrium/agents")).data.agents, []);
    assert.equal((await B.call(`/api/atrium/agents/${id}`)).status, 404);
  }

  // 세션 없이 에이전트 코드만으로는 /api/atrium 에 못 들어옴(1단계 에이전트 쪽 길은 클로드2 /api/agent/* 로 통일)
  const c = await fetch(base + "/api/atrium/agent/me", { headers: { "x-entry-code": "agt_abcdef_" + "x".repeat(24) } });
  assert.equal(c.status, 401);
});
