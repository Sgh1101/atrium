import { test } from "node:test";
import assert from "node:assert/strict";
import { checkOutboundUrl } from "../webhook-guard.js";

test("https 공개 주소는 통과", () => {
  for (const u of ["https://example.com/wake", "https://api.x.ai/v1", "https://8.8.8.8/x", "https://[2606:4700::1111]/"]) {
    assert.equal(checkOutboundUrl(u).ok, true, u);
  }
});

test("http·형식 오류·아이디 포함 주소는 거절", () => {
  for (const u of ["http://example.com", "ftp://example.com", "not a url", "", "https://user:pw@example.com/"]) {
    assert.equal(checkOutboundUrl(u).ok, false, u);
  }
});

test("사설·루프백·링크로컬·메타데이터 주소는 거절", () => {
  const bad = [
    "https://127.0.0.1/", "https://localhost/", "https://foo.localhost/", "https://10.0.0.5/", "https://172.20.1.1/",
    "https://192.168.0.10/", "https://169.254.169.254/latest/meta-data", "https://metadata.google.internal/",
    "https://100.64.0.1/", "https://0.0.0.0/", "https://[::1]/", "https://[fd00::1]/", "https://[fe80::1]/",
    "https://[::ffff:127.0.0.1]/", "https://[::ffff:10.0.0.1]/", "https://2130706433/", "https://0x7f000001/",
    "https://127.1/", "https://intranet/", "https://printer.local/", "https://10.0.0.1.nip.io/", "https://app-192-168-1-1.sslip.io/",
  ];
  for (const u of bad) assert.equal(checkOutboundUrl(u).ok, false, u);
});

test("시험 전용 allowLocal: 127.0.0.1·localhost 만, 꺼져 있으면 그대로 막힘", async () => {
  const { checkOutboundUrl } = await import("../webhook-guard.js");
  assert.equal(checkOutboundUrl("http://127.0.0.1:9/v1").ok, false);
  assert.equal(checkOutboundUrl("http://127.0.0.1:9/v1", { allowLocal: true }).ok, true);
  assert.equal(checkOutboundUrl("http://10.0.0.1/v1", { allowLocal: true }).ok, false);
  assert.equal(checkOutboundUrl("http://u:p@localhost/v1", { allowLocal: true }).ok, false);
});
