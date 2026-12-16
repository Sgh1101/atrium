// [제미나이 네온] 점검: 보안 규칙(정적 검사) + 시험 전부. 점검 에이전트와 사람이 같은 명령으로 확인한다.
//   npm run review            → 마지막 줄 (REVIEW_STATIC_ONLY=1 이면 정적 검사만, 빠름)
//   "점검 결과: n 통과 / m 실패" (실패가 있으면 종료 코드 1)
import { execSync, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + extra}`); };
const read = (f) => readFileSync(f, "utf8");
const tracked = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(f => f && existsSync(f) && !/package-lock\.json$|\.png$/.test(f));

console.log("── 보안 규칙 (정적 검사)");
// 1) 서버 런타임 코드의 바깥 요청(fetch)과 외부 호스트는 허용된 모듈·주소로만 제한
const runtimeSrc = tracked.filter(f => f.startsWith("src/") && !/^src\/phase1\/(tests|dev|migrate|ui)\//.test(f));
const OUTBOUND_MODS = new Set(["src/webhook.js", "src/auth-google.js", "src/parity/integrations.js", "src/parity/account.js", "src/parity/friends.js", "src/phase1/llm-adapter.js", "src/phase1/webhook-guard.js"]);
const INTERNAL_FETCH = /stub\.fetch\(|env\.ASSETS\.fetch\(|env\.AUTH\.get\(.*\)\.fetch\(|appStub\(.*\)\.fetch\(|async fetch\(req|fetchImpl:\s*\(u,\s*i\)\s*=>\s*fetch\(u,\s*i\)/;
const fetches = runtimeSrc
  .filter(f => !OUTBOUND_MODS.has(f))
  .flatMap(f => read(f).split("\n").map((l, i) => [f, i + 1, l]))
  .filter(([, , l]) => /\bfetch\s*\(/.test(l) && !INTERNAL_FETCH.test(l));
check("허용된 모듈 외 서버 코드에 바깥 요청(fetch) 없음", fetches.length === 0, fetches.map(x => `${x[0]}:${x[1]}`).join(", "));

const ALLOWED_HOSTS = new Set([
  "atrium.internal", "internal", "127.0.0.1", "localhost",
  "accounts.google.com", "oauth2.googleapis.com", "www.googleapis.com", "calendar.google.com",
  "api.notion.com", "api.openai.com", "api.anthropic.com", "api.x.ai", "generativelanguage.googleapis.com",
  "cloudflare-dns.com", "dns.google", "1.1.1.1",
]);
const hosts = runtimeSrc.flatMap(f => (read(f).match(/https?:\/\/([a-z0-9.-]+)/gi) || [])
  .map(u => [f, u.replace(/^https?:\/\//i, "").toLowerCase()])
  .filter(([, h]) => !ALLOWED_HOSTS.has(h))
  .map(([f2, h]) => `${f2}: ${h}`));
check("서버 런타임 코드에 미허용 외부 호스트 없음", hosts.length === 0, hosts.join(", "));

// 2) 비밀값이 저장소에 없다 (PEM 검증 정규식은 제외, 시험 파일의 더미 패턴만 예외)
const SECRET = [
  /agt_[A-Za-z0-9_-]{30,}/g,
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\r\n]+[A-Za-z0-9+/=]{16,}/g,
  /\bghp_[A-Za-z0-9]{30,}/g,
  /\bxox[abp]-[A-Za-z0-9-]{10,}/g,
  /\bsecret_[A-Za-z0-9]{30,}/g,
  /\bntn_[A-Za-z0-9]{30,}/g,
];
const IS_TEST = (f) => /^test\/|^src\/phase1\/tests\//.test(f);
const IS_DUMMY = (s) => /test|wrong|abcd|1234|0000|example|fake|dummy|mock|ABCDEF/i.test(s);
const leaks = tracked.flatMap(f => {
  const t = read(f);
  const hit = [];
  for (const re of SECRET) {
    for (const m of t.matchAll(re)) {
      if (IS_TEST(f) && IS_DUMMY(m[0])) continue;
      hit.push(`${f} (${re.source.slice(0, 14)}…)`);
      break;
    }
  }
  return hit;
});
check("저장소에 실제 비밀값처럼 생긴 문자열 없음", leaks.length === 0, leaks.join(", "));
check(".env · .dev.vars 는 저장소에 없음(무시 목록에 있음)", !tracked.some(f => /(^|\/)\.env|\.dev\.vars/.test(f)) && /\.dev\.vars/.test(read(".gitignore")) && /\.env/.test(read(".gitignore")));
check("wrangler.toml 에 비밀값 변수 없음([vars] 없음)", !/^\s*\[vars\]/m.test(read("wrangler.toml")));

// 3) 화면: 인라인 스크립트·스타일·이벤트 속성 없음 + CSP
const html = read("public/index.html"), js = read("public/app.js");
check("index.html: 인라인 <script>·style=·on…= 없음", !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html) && !/\sstyle=/i.test(html) && !/\son[a-z]+=/i.test(html));
check("app.js 템플릿: style=·on…= 없음", !/\sstyle=["']/.test(js) && !/\son(click|error|load|input|change)=/.test(js));
check("서버 데이터는 esc() 로 넣음(innerHTML 은 템플릿으로만)", (js.match(/\.innerHTML\s*=/g) || []).length > 0 && /const esc = /.test(js));
check("CSP 헤더: script-src 'self', frame-ancestors 'none'", /script-src 'self'/.test(read("public/_headers")) && /frame-ancestors 'none'/.test(read("public/_headers")));

// 4) 권한: 모든 에이전트 도구가 guard(또는 명시된 비데이터 규칙 엔진)를 먼저 지난다 · 기본 꺼짐 · 돈은 초안
const app = read("src/app.js");
const tools = (/toolsFor\(agent\) \{([\s\S]*?)\n  \}/.exec(app) || [])[1] || "";
const toolLines = tools.split("\n").filter(l => /^\s+\w+: async/.test(l));
const toolOk = (l) => {
  if (/^\s+securityCheck:\s*async\b/.test(l) && l.includes("grantList") && l.includes("this.securityCheck()")) return true; // grantList 제외 집계 숫자만 반환
  if (/^\s+say:\s*async\b/.test(l) && l.includes("this.say(")) return true; // 채널 말하기 권한·주제·비밀값 규칙 통과
  return l.indexOf("this.guard(") > -1 && l.indexOf("this.guard(") < (l.indexOf("return") === -1 ? Infinity : l.indexOf("return"));
};
check(`에이전트 도구 ${toolLines.length}개 모두 guard(또는 규칙 엔진) 먼저`, toolLines.length >= 8 && toolLines.every(toolOk), toolLines.filter(l => !toolOk(l)).join(" | "));
check("guard 는 매번 저장소에서 상태·권한을 다시 읽음", /guard\(agent, area, mode[^)]*\) \{\s*\n\s*const fresh = this\.agentRow\(agent\.id\)/.test(app));
check("처음 데이터·초기화에서 권한을 넣지 않음(기본 꺼짐)", !/INSERT INTO grants/.test((/seed\(\) \{([\s\S]*?)\n  \}/.exec(app) || [])[1] || "x") && !/grants/.test(read("src/seed.js")));
check("에이전트가 적는 돈은 항상 초안", /actor\.type === "agent" \? "draft"/.test(app));
check("에이전트 API 는 모두 tools(guard) 를 거침", (() => { const api = (/async agentApi\([\s\S]*?\n  \}\n/.exec(app) || [""])[0]; return !/this\.(listEvents|moneySummary|inboxSummary|profile|addTxn|addEvent|markAllRead|setProfile)\(/.test(api); })());
// 1년 보관 기한 자동 정리(pruneAudit)와 테스트 초기화(resetTestData/resetData) 외엔 audit 삭제·수정 금지
const appNoRetention = app
  .replace(/resetTestData\(\) \{[\s\S]*?\n  \}/, "")
  .replace(/pruneAudit\(\) \{[\s\S]*?\n  \}/, "");
check("기록을 지우거나 고치는 API 없음 (보관 기한 정리 제외)", !/DELETE FROM audit|UPDATE audit/.test(appNoRetention));

if (process.env.REVIEW_STATIC_ONLY === "1") { console.log(`\n점검 결과(정적만): ${pass} 통과 / ${fail} 실패`); process.exit(fail ? 1 : 0); }
console.log("\n── 시험");
const run = (name, cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 }); const out = (r.stdout || "") + (r.stderr || ""); const sum = (out.match(/(\d+ 통과 \/ \d+ 실패)|# pass \d+|# fail \d+/g) || []).join(" "); check(`${name} ${sum}`.trim(), r.status === 0, out.split("\n").filter(l => /✗|not ok|Error/.test(l)).slice(0, 8).join(" | ")); };
run("처리방침 대조", "node", ["scripts/privacy-recipients.mjs", "--check"]);
run("처리방침 표", "node", ["--test", "test/privacy-tables.test.mjs"]);
run("순수 함수", "node", ["--test", "test/unit.test.mjs"]);
run("API", "node", ["test/api.test.mjs"]);
let hasPw = false; try { createRequire(import.meta.url)("playwright"); hasPw = true; } catch {}
if (hasPw) run("화면", "node", ["test/ui.test.mjs"]); else console.log("· 화면 시험은 건너뜀(Playwright 없음): npm i -D playwright && npx playwright install chromium");

console.log(`\n점검 결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
