// M3. 웹훅: https 등록, http·사설 주소 거절, 깨우기 POST 한 번, 최근 상태, 미리보기에 비밀값 없음.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeService, fakeNet, dumpStore } from "./helpers.mjs";

const HOOK_SECRET = "Bearer hook-secret-value-987654321";

test("https 웹훅 등록 성공, 비밀값은 조회·저장소에 원문으로 없음", async () => {
  const { svc, store } = makeService();
  const r = await svc.create({ name: "웹훅봇", kind: "webhook", url: "https://agent.example.com/wake", secret: HOOK_SECRET });
  assert.equal(r.status, 201);
  assert.equal(r.agent.webhook.url, "https://agent.example.com/wake");
  assert.equal(r.agent.webhook.hasSecret, true);
  assert.ok(r.code, "웹훅 에이전트도 API 호출용 입장 코드를 받음");
  assert.ok(!JSON.stringify(await svc.list()).includes("hook-secret-value"));
  assert.ok(!(await dumpStore(store)).includes("hook-secret-value"), "암호화되어 저장");
});

test("http·사설 주소 웹훅은 거절", async () => {
  const { svc } = makeService();
  for (const url of ["http://agent.example.com/wake", "https://192.168.1.2/wake", "https://localhost/wake", "https://169.254.169.254/"]) {
    const r = await svc.create({ name: "x", kind: "webhook", url });
    assert.equal(r.status, 400, url);
  }
  assert.equal((await svc.list()).length, 0, "거절되면 에이전트가 만들어지지 않음");
});

test("깨우기: POST 한 번, 헤더에 비밀값, 본문에 메시지 내용 없음, 최근 상태 기록", async () => {
  const { svc, net, advance } = makeService();
  const c = await svc.create({ name: "웹훅봇", kind: "webhook", url: "https://agent.example.com/wake", header: "Authorization", secret: HOOK_SECRET });
  // 주인이 보낸 메시지가 깨우기를 부른다
  const chat = await svc.chat(c.agent.id, `내일 회의. 키는 sk-ant-abcdefghijklmnopqrstu 이고 코드는 ${c.code}`);
  assert.equal(chat.wake, 200);
  const r = { agent: await svc.view(await svc.get(c.agent.id)) };
  const hooks = net.calls.filter((x) => x.url.startsWith("https://agent.example.com"));
  assert.equal(hooks.length, 1);
  assert.equal(hooks[0].method, "POST");
  assert.equal(hooks[0].redirect, "manual");
  assert.equal(hooks[0].headers.authorization, HOOK_SECRET);
  assert.equal(hooks[0].body.text, "확인할 게 있어요");
  const body = JSON.stringify(hooks[0].body);
  for (const leak of ["회의", "sk-ant-", c.code, "preview"]) assert.ok(!body.includes(leak), leak);
  assert.equal(r.agent.webhook.lastStatus, 200);
  // 20초 안에 다시 깨우면 보내지 않음
  const again = await svc.wake(c.agent.id, { preview: "또" });
  assert.equal(again.wake, "throttled");
  assert.equal(net.calls.length, 1);
  advance(21_000);
  assert.equal((await svc.wake(c.agent.id, { preview: "또" })).ok, true);
});

test("깨우기 실패·시간 초과·리다이렉트는 상태만 남기고 데이터는 그대로", async () => {
  const { svc } = makeService({ net: fakeNet({ hookStatus: 500 }) });
  const c = await svc.create({ name: "봇", kind: "webhook", url: "https://agent.example.com/wake" });
  const r = await svc.wake(c.agent.id, { preview: "hi" });
  assert.equal(r.ok, false);
  assert.equal(r.agent.webhook.lastStatus, 500);
  assert.equal((await svc.get(c.agent.id)).status, "connected");

  const slow = makeService({ net: fakeNet({ hookDelayMs: 200 }) });
  const s = await slow.svc.create({ name: "느린봇", kind: "webhook", url: "https://agent.example.com/wake" });
  // 시간 제한을 짧게 확인하려고 guardedFetch 를 직접 쓰지 않고 sendWake 의 timeout 경로를 이용
  const { sendWake } = await import("../webhook-guard.js");
  const t = await sendWake({ url: "https://agent.example.com/wake" }, {}, { fetchImpl: slow.net.fetchImpl, timeoutMs: 20 });
  assert.equal(t.status, "timeout");
  assert.ok(s.agent);

  const red = makeService();
  const d = await red.svc.create({ name: "리다이렉트", kind: "webhook", url: "https://agent.example.com/redirect" });
  const rr = await red.svc.wake(d.agent.id, { preview: "x" });
  assert.equal(rr.ok, false);
  assert.equal(rr.agent.webhook.lastStatus, 302);
  assert.equal(red.net.calls.length, 1, "리다이렉트를 따라가지 않음");
});

test("전원을 끄거나 일시정지하면 깨우지 않음", async () => {
  const { svc, net } = makeService();
  const c = await svc.create({ name: "봇", kind: "webhook", url: "https://agent.example.com/wake" });
  await svc.update(c.agent.id, { enabled: false });
  assert.equal((await svc.wake(c.agent.id, {})).status, 403);
  await svc.update(c.agent.id, { enabled: true, status: "paused" });
  assert.equal((await svc.wake(c.agent.id, {})).status, 403);
  assert.equal(net.calls.length, 0);
});
