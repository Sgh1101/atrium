// 기존 허브 기능 영역 시험: test/parity-*.test.mjs 를 하나씩 돌린다(각 파일이 startServer 로 자기 서버를 띄움)
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const files = readdirSync(new URL(".", import.meta.url)).filter(f => /^parity-.*\.test\.mjs$/.test(f)).sort();
let failed = 0;
for (const f of files) {
  console.log(`\n== ${f}`);
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(f, import.meta.url))], { stdio: "inherit" });
  if (r.status !== 0) { failed++; console.log(`✗ ${f} 실패 (${r.status})`); }
}
console.log(`\nparity: ${files.length - failed}/${files.length} 파일 통과`);
process.exit(failed ? 1 : 0);
