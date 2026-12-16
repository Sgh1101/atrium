// 처리방침 "AI 종류별로 메시지를 받는 회사" 표를 public/presets.json 에서 만든다 (10단계).
//   node scripts/privacy-recipients.mjs        → public/privacy.html 의 표시 구간을 다시 씀
//   node scripts/privacy-recipients.mjs --check → 바뀔 게 있으면 1 로 끝남(시험용)
import { readFileSync, writeFileSync } from "node:fs";
const root = new URL("..", import.meta.url);
const P = JSON.parse(readFileSync(new URL("public/presets.json", root), "utf8")).presets;
const host = (u) => (u || "").replace(/^https?:\/\/([^/]+).*/, "$1");
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// 서버가 키로 대신 부르는 것(src/hosted.js PRESETS 와 같은 조건)
const hosted = P.filter(p => (p.methods || []).includes("api_key") && ["openai", "anthropic"].includes(p.protocol));
const rows = [];
for (const p of hosted) rows.push([p.name, p.id === "custom-openai" ? "이용자가 입력한 주소의 운영자" : p.vendor, "API 키(Atrium 서버가 대신 호출)", p.id === "custom-openai" ? "이용자가 입력한 주소" : host(p.defaultBaseUrl)]);
const how = { "now-poll": "코드로 연결(에이전트가 Atrium 에서 가져감)", mcp: "MCP 커넥터(그 앱이 Atrium 에서 가져감)", bridge: "이용자 기기·봇 중계(이용자가 설치)" };
for (const p of P.filter(p => how[p.implStatus])) {
  const who = p.id === "atrium-agent-code" ? "이용자가 연결한 에이전트의 운영자" : p.implStatus === "bridge" && /로컬/.test(p.category) ? `이용자 기기(${p.vendor} 프로그램, 밖으로 안 나감)` : p.id === "langflow-flowise" ? "이용자가 운영하는 서버" : p.vendor;
  rows.push([p.name, who, how[p.implStatus], "그 서비스"]);
}
rows.push(["체험 비서(아라·모리)", "Cloudflare, Inc.", "Workers AI(키 없음, Atrium 서버 안)", "Cloudflare 내부"]);
const html = `<!-- recipients:start (scripts/privacy-recipients.mjs 가 public/presets.json 에서 만듦 — 손으로 고치지 마세요) -->
<details class="card"><summary>AI 종류별로 메시지를 받는 회사 (${rows.length}개)</summary>
<p class="fine">이용자가 그 AI를 연결했을 때만 해당합니다. 받는 회사의 나라는 회사마다 다릅니다【법률 검토 — 빈칸: 나라별 국외 이전 표기】.</p>
<table class="doctable">
<thead><tr><th scope="col">AI(연결할 때 고르는 이름)</th><th scope="col">메시지를 받는 곳</th><th scope="col">방식</th><th scope="col">보내는 주소</th></tr></thead>
<tbody>
${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("\n")}
</tbody>
</table>
</details>
<!-- recipients:end -->`;
const md = `<!-- recipients:start (scripts/privacy-recipients.mjs 가 public/presets.json 에서 만듦) -->
**AI 종류별로 메시지를 받는 회사** (이용자가 그 AI를 연결했을 때만. 나라별 표기는 【법률 검토 — 빈칸】)

| AI | 받는 곳 | 방식 | 보내는 주소 |
|---|---|---|---|
${rows.map(r => `| ${r.map(c => String(c).replace(/\|/g, "/")).join(" | ")} |`).join("\n")}
<!-- recipients:end -->`;
const check = process.argv.includes("--check");
let stale = 0;
for (const [file, block, anchor] of [["public/privacy.html", html, "<h2>5. 처리 위탁과 국외 이전</h2>"]]) {
  const url = new URL(file, root); const s = readFileSync(url, "utf8");
  const re = /<!-- recipients:start[\s\S]*?<!-- recipients:end -->/;
  if (!re.test(s) && !s.includes(anchor)) { console.log(`${file}: 표 자리(표식·제목)를 못 찾음`); process.exitCode = 1; continue; } // [클로드1] fail-open 막기 (점검 #4)
  const next = re.test(s) ? s.replace(re, block) : s.replace(anchor, `${block}\n\n${anchor}`);
  if (next !== s) { stale++; if (!check) writeFileSync(url, next); }
  console.log(`${file}: ${next !== s ? (check ? "다시 만들어야 해요" : "고침") : "그대로"}`);
}
if (check && stale) process.exit(1);
