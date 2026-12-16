import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets, hasSecret, MASK } from "../secret-scan.js";

test("흔한 키 형태와 알려진 비밀값을 가린다", () => {
  const samples = [
    "sk-proj-abcdefghijklmnop1234", "sk-ant-api03-abcdefghijklmnop", "xai-abcdefghijklmnopqrst",
    "ghp_abcdefghijklmnopqrstuvwxyz12", "AKIAABCDEFGHIJKLMNOP", "Bearer abcdefghijklmnopqrst",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk", "비밀번호: hunter2hunter2",
  ];
  for (const s of samples) {
    const r = redactSecrets(`앞 ${s} 뒤`);
    assert.ok(r.includes(MASK), s);
    assert.ok(!r.includes(s), s);
  }
  assert.equal(redactSecrets("내 코드는 MyEntryCode123", ["MyEntryCode123"]), `내 코드는 ${MASK}`);
});

test("평범한 문장은 그대로", () => {
  const t = "내일 3시에 치과 가요. 점심 9000원.";
  assert.equal(redactSecrets(t), t);
  assert.equal(hasSecret(t), false);
});

test("클로드2 감지 규칙(secretsIn)과 합침: 에이전트 코드·주민번호·카드 번호", async () => {
  const { redactSecrets, hasSecret } = await import("../secret-scan.js");
  const agt = "agt_abcdef_" + "Q".repeat(24);
  assert.ok(!redactSecrets(`코드는 ${agt} 입니다`).includes(agt));
  assert.ok(hasSecret("번호 900101-1234567"));
  assert.ok(!redactSecrets("번호 900101-1234567").includes("1234567"));
  const card = "4111 1111 1111 1111";
  assert.ok(hasSecret(card));
  assert.ok(!redactSecrets(`카드 ${card}`).includes("1111 1111"));
  assert.equal(redactSecrets("내일 3시에 회의해요"), "내일 3시에 회의해요");
});
