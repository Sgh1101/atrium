// 웹 데모 만들기: node demo/build.mjs → demo/dist/ (Vercel 에 그대로 올리는 정적 사이트)
//  /            소개 페이지 (demo/landing.*)
//  /app.html    실제 앱 화면(public/index.html) + 가짜 서버(demo/mock/server.js)
//  /demo/srv/   서버 규칙 코드 복사본(src/agents.js 등) — 데모가 실제 앱과 같은 규칙으로 답하게
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "demo", "dist");
const r = (...p) => path.join(ROOT, ...p), o = (...p) => path.join(OUT, ...p);
const copy = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); };

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1) 실제 앱 화면 (public/) — index.html 은 app.html 로 바꿔 가짜 서버를 먼저 싣는다
fs.cpSync(r("public"), OUT, { recursive: true, filter: (src) => !/[\\/]_headers$/.test(src) });
fs.rmSync(o("index.html"));
const appHtml = fs.readFileSync(r("public", "index.html"), "utf8");
const APP_TAG = '<script type="module" src="/app.js"></script>';
if (!appHtml.includes(APP_TAG)) throw new Error("public/index.html 에서 app.js 줄을 못 찾았어요");
fs.writeFileSync(o("app.html"), appHtml
  .replace("<title>Atrium</title>", "<title>Atrium 웹 데모</title>")
  .replace(APP_TAG, `<link rel="stylesheet" href="/demo/demo.css">\n<script type="module" src="/demo/server.js"></script>\n${APP_TAG}\n<script type="module" src="/demo/demo-ui.js"></script>`));

// 2) 소개 페이지
fs.copyFileSync(r("demo", "landing.html"), o("index.html"));
copy(r("demo", "landing.css"), o("demo", "landing.css"));
copy(r("demo", "landing.js"), o("demo", "landing.js"));

// 3) 가짜 서버 + 서버 규칙 코드 복사본
for (const f of fs.readdirSync(r("demo", "mock"))) copy(r("demo", "mock", f), o("demo", f));
for (const f of ["agents.js", "perm.js", "channels.js", "inbox.js", "lib/time.js", "lib/money.js"]) copy(r("src", f), o("demo", "srv", f));
const fx = fs.readFileSync(r("demo", "fixtures.json"), "utf8"); JSON.parse(fx);
fs.writeFileSync(o("demo", "fixtures.js"), `// node demo/record.mjs 로 로컬 서버에서 녹화한 체험 데이터 (가짜)\nexport default ${fx};\n`);

// 4) Vercel 설정: /privacy 처럼 .html 없이도 열리게, 기본 보안 헤더
fs.writeFileSync(o("vercel.json"), JSON.stringify({
  cleanUrls: true,
  headers: [{ source: "/(.*)", headers: [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    { key: "Content-Security-Policy", value: "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'" },
  ] }],
}, null, 2));

// 5) Vercel 이 저장소에서 직접 빌드할 때(VERCEL=1): 저장소 루트에 vercel.json 을 두지 않고
//    Build Output API(.vercel/output)로 같은 설정(헤더 · .html 없는 주소)을 넘긴다.
if (process.env.VERCEL) {
  const VO = r(".vercel", "output");
  fs.rmSync(VO, { recursive: true, force: true });
  fs.cpSync(OUT, path.join(VO, "static"), { recursive: true });
  const hdr = Object.fromEntries(JSON.parse(fs.readFileSync(o("vercel.json"), "utf8")).headers[0].headers.map(h => [h.key, h.value]));
  fs.writeFileSync(path.join(VO, "config.json"), JSON.stringify({ version: 3, routes: [
    { src: "/(.*)", headers: hdr, continue: true },
    { handle: "filesystem" },
    { src: "^/([^.]+?)/?$", dest: "/$1.html", check: true },
  ] }, null, 2));
  console.log("Vercel Build Output API: .vercel/output 작성");
}

const count = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(path.join(d, e.name)) : 1), 0);
console.log(`demo/dist: 파일 ${count(OUT)}개`);
