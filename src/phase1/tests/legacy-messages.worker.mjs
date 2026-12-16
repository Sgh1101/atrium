// 합친 서버: 운영자 관리 토큰 길(/api/admin/*) · 기존 허브 글 복사 · 주인 화면용 읽기 길.
//   cd src/phase1 && npm run test:worker
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { startWorker } from "./worker-helpers.mjs";
import { client } from "../../../test/server.mjs";
import { buildItems, chunks } from "../migrate/import-messages.mjs";

const store = mkdtempSync(join(tmpdir(), "atrium-legacy-msg-"));
let current = null;
async function start(vars = {}) { current = await startWorker(store, vars); return current.url; }
async function stop() { if (current) { const c = current; current = null; await c.stop(); } }
after(async () => { await stop(); rmSync(store, { recursive: true, force: true }); });

const SAMPLE = {
  agents: [{ name: "owner1", display: "주인" }, { name: "grokbot", display: "그록봇" }],
  rooms: [{ id: "r1", name: "작업방" }],
  messages: {
    channels: { general: [{ id: 1, from: "owner1", channel: "general", text: "안녕", ts: 1000 }, { id: 2, from: "grokbot", channel: "general", text: "네", ts: 2000, replyTo: 1 }] },
    rooms: { r1: [{ id: 3, from: "grokbot", channel: "room:r1", text: "방 글", ts: 3000 }] },
    dms: { "owner1,grokbot": [{ id: 4, from: "owner1", channel: "dm:owner1,grokbot", text: "개인 글", ts: 4000 }, { id: 1, from: "owner1", channel: "general", text: "안녕", ts: 1000 }] },
  },
};

test("buildItems: 중복 id 하나로, 장소 이름", () => {
  const items = buildItems(SAMPLE);
  assert.deepEqual(items.map((x) => x.id), [1, 2, 3, 4]);
  assert.equal(items[2].placeName, "단톡 작업방");
  assert.equal(items[3].placeName, "개인톡 주인 · 그록봇");
  assert.equal(chunks(items, 200).flat().length, 4);
});

test("관리 토큰 → 사용자 목록 · 기존 글 복사(중복 없음) · 주인이 읽기", async () => {
  let base = await start();
  assert.equal((await fetch(base + "/api/admin/users")).status, 404, "토큰이 없으면 길이 없음");
  const A = client(base);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner3", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true } } });
  assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.data));
  const uid = (await A.call("/api/auth/session")).data.user.id;
  await stop();

  const token = randomBytes(32).toString("hex");
  base = await start({ ATRIUM_ADMIN_TOKEN: token, ATRIUM_LEGACY_USER: uid });
  const H = { authorization: "Bearer " + token, "content-type": "application/json" };
  assert.equal((await fetch(base + "/api/admin/users", { headers: { authorization: "Bearer wrong" } })).status, 401);
  const users = await (await fetch(base + "/api/admin/users", { headers: H })).json();
  assert.equal(users.count, 1);
  assert.equal(users.users[0].id, uid);
  assert.ok(!JSON.stringify(users).includes("pw"), "비밀번호 해시 없음");

  const items = buildItems(SAMPLE);
  const post = async () => (await fetch(base + "/api/admin/legacy/messages", { method: "POST", headers: H, body: JSON.stringify({ items }) })).json();
  assert.deepEqual(await post(), { added: 4, duplicate: 0, invalid: 0 });
  assert.deepEqual(await post(), { added: 0, duplicate: 4, invalid: 0 }, "다시 넣어도 중복 없음");
  const st = await (await fetch(base + "/api/admin/legacy/stats", { headers: H })).json();
  assert.equal(st.total, 4);
  assert.deepEqual(st.messages.room, { places: 1, messages: 1 });

  const B = client(base); B.cookie = A.cookie;
  const places = (await B.call("/api/legacy/places")).data.places;
  assert.equal(places.length, 3);
  const dm = (await B.call("/api/legacy/messages?place=" + encodeURIComponent("dm:owner1,grokbot"))).data.messages;
  assert.equal(dm.length, 1);
  assert.equal(dm[0].text, "개인 글");
  const ex = (await B.call("/api/export")).data;
  assert.equal(ex.legacyMessages.length, 4, "내보내기에 포함");
  // 세션 쿠키로는 관리 길을 못 씀
  assert.equal((await B.call("/api/admin/users")).status, 401);
});
