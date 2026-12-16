// 채팅 입력 → 에이전트 응답 시간 측정 (대조표 #42). 로컬 wrangler dev + 임시 저장소만 쓴다(실제 사용자 데이터·배포 서버에 쓰지 않음).
//   node scripts/latency.mjs [--n 50] [--poll 1000] [--gap 800] [--no-write]
// 흐름(한 번): 주인이 일반 채널에 "@Bot ping-i" → 에이전트 흉내가 받음(① /api/agent/wait 롱폴링 또는 ② /api/pending 폴링)
//   → replyTo 로 답장 → 주인 쪽이 답장을 봄(/api/chat-wait 롱폴링 = 화면이 바로 받는 경우).
// 시간은 모두 이 프로세스 한 시계(performance.now)로 잰다. 서버 안 시간은 wait 응답의 Server-Timing 헤더로.
import { writeFileSync } from "node:fs";
import { startServer, client, agentClient } from "../test/server.mjs";

const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg("n", 50), POLL = arg("poll", 1000), GAP = arg("gap", 800), WRITE = !process.argv.includes("--no-write");
const UI_POLL = 4000; // 지금 대화 화면(public/app.js)의 새 글 확인 주기
const now = () => performance.now();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)] : NaN; };
const stat = (a) => ({ n: a.length, p50: pct(a, 50), p95: pct(a, 95), max: Math.max(...a), mean: a.reduce((x, y) => x + y, 0) / (a.length || 1) });
const f = (x) => Number.isFinite(x) ? `${Math.round(x)}` : "-";

const srv = await startServer();
const results = {};
try {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "측정", login: "latency", password: "correct-horse-9", consent: { terms: true, privacy: true, age14: true }, demo: false } });
  if (r.status !== 200) throw new Error("가입 실패 " + JSON.stringify(r.data));
  const c = await A.call("/api/agents/connect", { method: "POST", body: { name: "Bot" } });
  const code = (await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json())).code;
  const bot = agentClient(srv.url, code);
  // 예열(첫 요청의 모듈 로드·DO 시작은 빼고 잰다)
  await bot("/api/pending"); await A.call("/api/messages?channel=general");

  async function run(mode) {
    const seen = new Map(); // 글 id → 에이전트가 받은 시각
    const sv = []; // Server-Timing wait;dur
    let stop = false, since = (await bot("/api/agent/wait?timeout=0")).data.nextSince;
    const replied = new Set();
    const reply = async (id) => { if (replied.has(id)) return; replied.add(id); for (let i = 0; i < 5; i++) { const x = await bot("/api/messages", { method: "POST", body: { replyTo: id, text: `pong ${id}` } }); if (x.status !== 429) return; await sleep(200); } };
    const agentLoop = (async () => {
      while (!stop) {
        if (mode === "wait") {
          const res = await fetch(`${srv.url}/api/agent/wait?since=${since}&timeout=25&tasks=0`, { headers: { "x-entry-code": code } });
          const t = now(); const d = await res.json();
          const m = /wait;dur=(\d+)/.exec(res.headers.get("server-timing") || ""); if (m && !d.timedOut) sv.push(+m[1]);
          since = d.nextSince ?? since;
          for (const msg of d.messages || []) if (/^@Bot ping-/.test(msg.text)) { seen.set(msg.id, t); await reply(msg.id); }
        } else {
          const d = (await bot("/api/pending")).data; const t = now();
          for (const msg of d.messages || []) if (msg.type === "message" && /^@Bot ping-/.test(msg.text)) { if (!seen.has(msg.id)) seen.set(msg.id, t); await reply(msg.id); }
          await sleep(POLL);
        }
      }
    })();
    const rows = [];
    for (let i = 0; i < N; i++) {
      const last = (await A.call("/api/messages?channel=general&limit=1")).data.messages.at(-1)?.id || 0;
      const t0 = now();
      const p = await A.call("/api/messages", { method: "POST", body: { channel: "general", text: `@Bot ping-${mode}-${i}` } });
      const t1 = now(); const id = p.data.message.id;
      let after = Math.max(last, id), got = null;
      while (!got) {
        const w = await A.call(`/api/chat-wait?channel=general&after=${after}&timeout=25`);
        for (const m of w.data.messages || []) { after = Math.max(after, m.id); if (m.replyTo === id && m.author === "agent") got = now(); }
        if (now() - t0 > 60000) throw new Error(`${mode} ${i}: 60초 안에 답장이 없어요`);
      }
      rows.push({ post: t1 - t0, recv: (seen.get(id) ?? NaN) - t0, total: got - t0 });
      await sleep(GAP); // 에이전트 말하기 속도 규칙(0.7초에 한 번)보다 넉넉히
    }
    stop = true;
    if (mode === "wait") { await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Bot 측정 끝" } }); }
    await agentLoop;
    return { total: stat(rows.map(x => x.total)), recv: stat(rows.map(x => x.recv).filter(Number.isFinite)), post: stat(rows.map(x => x.post)), server: sv.length ? stat(sv) : null };
  }
  console.log(`측정: N=${N}, 에이전트 폴링 ${POLL}ms, 회차 사이 ${GAP}ms, 서버 ${srv.url} (임시 저장소)`);
  results.wait = await run("wait");
  results.pending = await run("pending");
} finally {
  await srv.stop();
}

const line = (name, s) => `| ${name} | ${s.n} | ${f(s.p50)} | ${f(s.p95)} | ${f(s.max)} | ${f(s.mean)} |`;
const table = [
  "| 구간 (ms) | 횟수 | p50 | p95 | max | 평균 |", "|---|---|---|---|---|---|",
  line("① wait 롱폴링: 입력 → 주인이 답장 봄", results.wait.total),
  line("① wait: 입력 → 에이전트가 받음", results.wait.recv),
  line("① wait: 주인 글 저장(POST 응답)", results.wait.post),
  ...(results.wait.server ? [line("① wait: 서버 안 대기 시간(Server-Timing)", results.wait.server)] : []),
  line(`② pending ${POLL}ms 폴링: 입력 → 주인이 답장 봄`, results.pending.total),
  line(`② pending: 입력 → 에이전트가 받음`, results.pending.recv),
].join("\n");
console.log("\n" + table);
const uiAdd = UI_POLL / 2;
console.log(`\n지금 대화 화면은 ${UI_POLL / 1000}초마다 새 글을 확인해서, 화면에 보이기까지 평균 +${uiAdd}ms(최대 +${UI_POLL}ms)가 더해져요. /api/chat-wait 로 바꾸면 이 부분이 없어져요.`);

if (WRITE) {
  const day = new Date().toISOString().slice(0, 10);
  writeFileSync(new URL("../docs/LATENCY.md", import.meta.url), `# 채팅 입력 → 에이전트 응답 시간 (대조표 #42)

- 측정: \`node scripts/latency.mjs\` (${day}, Node ${process.version}, 로컬 \`wrangler dev --local\` + **임시 저장소**. 실제 사용자 데이터·배포 서버에는 쓰지 않음)
- 한 번의 흐름: 주인이 일반 채널에 \`@Bot ping-i\` 를 보냄 → 에이전트 흉내가 받음 → \`replyTo\` 로 답장 → 주인 쪽이 답장을 봄
- 에이전트가 받는 방법 두 가지
  - ① \`GET /api/agent/wait?since=&timeout=25\` 롱폴링: 새 글·일이 생기면 서버(DO 메모리)가 기다리던 요청을 바로 깨움
  - ② \`GET /api/pending\` 를 ${POLL}ms 마다 폴링 (기존 허브 방식. 실제 봇은 5분 주기 + 웹훅 깨우기)
- 주인 쪽은 \`GET /api/chat-wait\`(롱폴링)로 답장을 받음 = 화면이 새 글을 바로 받는 경우
- 회차 N=${N}, 회차 사이 ${GAP}ms 쉼(에이전트 말하기 속도 규칙 0.7초 때문). 시계는 측정 프로세스 하나(\`performance.now\`)

${table}

## 읽는 법
- 로컬 측정이라 네트워크 왕복(사용자 ↔ Cloudflare, 에이전트 서버 ↔ Cloudflare)은 거의 0 이에요. 배포 뒤에는 왕복마다 수십 ms 가 더해져요(주인 글 저장 1번 + 에이전트 받기 1번 + 답장 1번 + 주인 받기 1번).
- ② 폴링 방식은 폴링 주기의 절반 정도가 평균으로 더해져요(주기 ${POLL}ms → 평균 약 +${POLL / 2}ms). 실제 봇이 5분마다 확인하면 평균 2.5분이에요. 웹훅을 등록하면 5초 안에 깨워요.
- **지금 대화 화면**은 ${UI_POLL / 1000}초마다 새 글을 확인해서 화면에 보이기까지 평균 +${uiAdd}ms(최대 +${UI_POLL}ms)가 더해져요. 화면이 \`/api/chat-wait\` 를 쓰면 이 부분이 없어져요(디자인 영역 몫, needs/agentapi.md 에 적음).
- 서버 안 단계 시간: wait 응답의 \`Server-Timing: wait;dur=…, query;dur=…\` 로 봐요. 주인 글 저장(say) 단계는 공용 파일(src/app.js)을 고치지 않아 바깥 시간(POST 응답 시간)만 쟀어요.
- 에이전트가 답을 만드는 시간(모델 호출 등)은 들어 있지 않아요. 흉내는 받자마자 답해요.
`);
  console.log("docs/LATENCY.md 에 적었어요");
}
process.exit(0);
