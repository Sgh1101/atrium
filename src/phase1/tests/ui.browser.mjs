// M1 화면 테스트(Chromium). 가짜 LLM 을 끼운 로컬 서버로 로그인·추가·권한·대화·끊기 흐름을 본다.
// 실행: npm run test:phase1:ui
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { AgentService, MemoryStore } from "../index.js";
import { startPhase1Server } from "../dev/phase1-http.mjs";
import { fakeNet, GOOD_KEY, MASTER } from "./helpers.mjs";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { chromium = null; }

const OWNER = "owner-check-code-1234";
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/u;
let srv, browser, page, service, net;
const errors = [];

before(async () => {
  if (!chromium) return;
  net = fakeNet();
  service = new AgentService({ store: new MemoryStore(), env: { ATRIUM_KEY_SECRET: MASTER }, fetchImpl: net.fetchImpl });
  srv = await startPhase1Server({ service, ownerCode: OWNER });
  browser = await chromium.launch();
  page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
});
after(async () => { await browser?.close(); srv?.server.close(); });

const url = () => `http://127.0.0.1:${srv.port}/`;
const skip = () => !chromium;

test("로그인: 틀린 코드는 거절, 맞으면 빈 목록 안내", { skip: skip() }, async () => {
  await page.goto(url());
  await page.fill("#owner-code", "wrong-code-0000");
  await page.click("#login-form button[type=submit]");
  await page.waitForFunction(() => document.getElementById("login-error").textContent.length > 0);
  assert.equal(await page.textContent("#login-error"), "코드가 맞지 않아요");
  await page.fill("#owner-code", OWNER);
  await page.click("#login-form button[type=submit]");
  await page.waitForSelector("#list-view:not([hidden])");
  assert.ok(await page.isVisible("#empty"));
  assert.ok((await page.textContent("#empty")).includes("연결된 에이전트가 없어요"));
});

test("입장 코드 에이전트 추가: 코드는 한 번만 보이고, 권한 스위치가 서버에 바로 저장", { skip: skip() }, async () => {
  await page.click("#add-open");
  await page.fill("#add-name", "치즈");
  await page.click("#add-submit");
  await page.waitForSelector("#code-view:not([hidden])");
  const code = (await page.textContent("#code-value")).trim();
  assert.ok(code.length >= 20);
  await page.click("#code-done");
  await page.waitForSelector("#detail-view:not([hidden])");
  assert.equal(await page.textContent("#code-value"), "", "닫으면 화면에서도 지움");
  assert.ok(!(await page.content()).includes(code));

  const id = (await service.list())[0].id;
  const sw = page.locator('#d-scopes [role="switch"]').nth(4); // ledger.write
  assert.equal(await sw.getAttribute("aria-checked"), "false");
  await sw.click();
  await page.waitForFunction(() => document.querySelectorAll('#d-scopes [role="switch"]')[4].getAttribute("aria-checked") === "true");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await service.get(id)).scopes["ledger.write"], true);
  const chatSw = page.locator('#d-scopes [role="switch"]').first();
  assert.equal(await chatSw.getAttribute("aria-checked"), "true", "chat.reply 는 처음부터 켜짐");
});

test("전원 끄기 안내, 일시정지, 연결 끊기", { skip: skip() }, async () => {
  await page.click("#d-power");
  await page.waitForSelector("#d-note:not([hidden])");
  assert.ok((await page.textContent("#d-note")).includes("전원이 꺼져"));
  await page.click("#d-power");
  await page.click("#d-pause");
  await page.waitForFunction(() => document.getElementById("d-pause").textContent === "다시 켜기");
  await page.click("#d-revoke");
  await page.waitForFunction(() => document.getElementById("d-note").textContent.includes("끊겼어요"));
  assert.ok(await page.isDisabled("#d-power"));
});

test("API 키 에이전트: 연결 후 바로 대화, 키는 화면에 다시 안 나옴", { skip: skip() }, async () => {
  await page.click("#detail-back");
  await page.waitForSelector("#list-view:not([hidden])");
  await page.click("#add-open");
  await page.fill("#add-name", "지피티");
  await page.check('input[name="kind"][value="api"]');
  await page.selectOption("#add-preset", "openai");
  await page.fill("#add-model", "gpt-test");
  await page.fill("#add-key", GOOD_KEY);
  await page.click("#add-submit");
  await page.waitForSelector("#detail-view:not([hidden])");
  assert.ok(!(await page.content()).includes(GOOD_KEY));
  assert.ok((await page.textContent("#d-api-info")).includes(GOOD_KEY.slice(-4)));
  await page.fill("#d-chat-text", "안녕");
  await page.click("#d-chat-form button[type=submit]");
  await page.waitForFunction(() => document.querySelectorAll("#d-chat li.agent").length >= 1 && document.getElementById("d-chat").textContent.includes("안녕하세요"));
});

test("잘못된 API 키는 오류 문구만 보이고 키는 안 보임", { skip: skip() }, async () => {
  await page.click("#detail-back");
  await page.click("#add-open");
  await page.fill("#add-name", "틀린키");
  await page.check('input[name="kind"][value="api"]');
  await page.fill("#add-model", "gpt-test");
  await page.fill("#add-key", "sk-wrong-key-000000000000");
  await page.click("#add-submit");
  await page.waitForFunction(() => document.getElementById("add-error").textContent.includes("연결 시험 실패"));
  assert.ok(!(await page.textContent("#add-error")).includes("sk-wrong"));
});

test("이모지 없음, 스위치마다 이름 있음, 스크립트 오류 없음", { skip: skip() }, async () => {
  await page.click("#add-cancel");
  await page.waitForSelector("#list-view:not([hidden])");
  const text = await page.evaluate(() => document.body.innerText);
  assert.ok(!EMOJI.test(text), "화면 글자에 이모지 없음");
  const files = ["index.html", "app.js", "style.css"];
  for (const f of files) {
    const body = await (await fetch(url() + f)).text();
    assert.ok(!EMOJI.test(body), f);
  }
  await page.locator("#agents .open").last().click();
  await page.waitForSelector("#detail-view:not([hidden])");
  const unnamed = await page.evaluate(() => [...document.querySelectorAll('[role="switch"]')].filter((s) => {
    const id = s.getAttribute("aria-labelledby");
    return !(id && document.getElementById(id)?.textContent.trim());
  }).length);
  assert.equal(unnamed, 0);
  assert.deepEqual(errors, []);
});
