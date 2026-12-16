// 저장소 트랜잭션: 실패하면 되돌림, DO storage.transaction 모양에 맞음.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryStore, DurableStore } from "../store.js";

test("MemoryStore: 트랜잭션 중 실패하면 전부 되돌린다", async () => {
  const s = new MemoryStore();
  await s.put("a", 1);
  await assert.rejects(s.transaction(async (tx) => { await tx.put("a", 2); await tx.put("b", 3); throw new Error("x"); }));
  assert.equal(await s.get("a"), 1);
  assert.equal(await s.get("b"), undefined);
});

test("DurableStore: storage.transaction 안에서 같은 이름공간으로 쓴다", async () => {
  const raw = new MemoryStore();
  let used = false;
  const fakeStorage = {
    get: (k) => raw.get(k), put: (k, v) => raw.put(k, v), delete: (k) => raw.delete(k), list: (o) => raw.list(o),
    transaction: async (fn) => { used = true; return raw.transaction((tx) => fn(tx)); },
  };
  const s = new DurableStore(fakeStorage);
  await s.transaction(async (tx) => { await tx.put("x", 1); });
  assert.equal(used, true);
  assert.equal(await raw.get("atrium:x"), 1);
  assert.deepEqual([...(await s.list({ prefix: "x" })).keys()], ["x"]);
});
