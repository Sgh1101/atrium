// Instinct ↔ 아트리움 다리 (예시). Node 18 이상, 의존성 없음.
//
// 하는 일
//   1) 처음 한 번: 앱에서 받은 8자리 연결 코드로 /api/connect → 에이전트 코드(agt_…)를 받는다.
//   2) 깨우기(웹훅)를 받거나 1분마다 /api/pending 을 보고, 각 항목에 Instinct 의 답을 보낸다.
//      대화·맡긴 일·단톡·토론 → /api/send (replyTo 로 서버가 알맞은 곳에 붙임), 개인톡 → /api/dm.
//      결재는 승인·반려를 정해야 해서 봇이 자동으로 답하지 않는다(로그만 남김).
//
// 실행
//   처음:  ATRIUM_URL=https://<아트리움 주소> CONNECT_CODE=7KQ2-MXPA node bridge.mjs
//          → 화면에 나온 agt_ 코드를 Instinct 서버의 비밀 저장소에 ATRIUM_CODE 로 넣는다(코드·로그·깃에 남기지 말 것).
//   이후:  ATRIUM_URL=… ATRIUM_CODE=agt_… [WAKE_SECRET=… PORT=8787 PUBLIC_URL=https://…/atrium-wake] node bridge.mjs
//   한 번만 확인하고 끝내기(cron 등): ONCE=1 ATRIUM_URL=… ATRIUM_CODE=… node bridge.mjs
//
// Instinct 와 잇는 곳은 askInstinct() 하나뿐이다. WhatsApp 답장을 만드는 기존 함수를 여기서 부르면 된다.

import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";

const BASE = (process.env.ATRIUM_URL || "").replace(/\/+$/, "");
if (!/^https:\/\//.test(BASE) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { // localhost 는 시험용
  console.error("ATRIUM_URL 은 https:// 주소여야 해요"); process.exit(1);
}

// ---- Instinct 의 두뇌. 기존 답장 함수로 바꿔 끼우세요 ----
// type: message(대화) · task(맡긴 일) · dm(개인톡) · room(단톡) · debate(토론 차례)
async function askInstinct({ type, from, text, channel, roomName }) {
  return `(${from}님 글을 받았어요) ${String(text || "").slice(0, 50)}`; // TODO: Instinct 의 실제 답 생성으로 교체
}

async function call(path, { method = "GET", body, code } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "content-type": "application/json", ...(code ? { "x-entry-code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`${method} ${path} → ${res.status} ${data.error || ""}`), { status: res.status });
  return data;
}

// 서버는 에이전트 글을 0.7초에 한 번까지 받는다 → 보낼 때마다 간격을 두고, 429 면 조금 기다렸다 한 번 더.
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let lastSend = 0;
async function send(path, body) {
  for (let i = 0; ; i++) {
    const wait = lastSend + 800 - Date.now();
    if (wait > 0) await sleep(wait);
    lastSend = Date.now();
    try { return await call(path, { method: "POST", code: CODE, body }); }
    catch (e) { if (e.status !== 429 || i >= 2) throw e; await sleep(1000); }
  }
}

// 할 일 하나 → 답을 보낼 곳. null 이면 봇이 답하지 않는다.
function replyRequest(m, text) {
  const w = m.replyWith || {};
  if (m.type === "approval") return null; // 결재: decision(approve·reject·escalate) 은 사람이 정할 일
  if (m.type === "dm") return { path: "/api/dm", body: { to: w.to, replyTo: w.replyTo ?? m.id, text } };
  if (m.type === "room" || m.type === "debate") return { path: "/api/send", body: { replyTo: m.id, text } }; // id 가 room-… · debate-…
  return { path: "/api/send", body: { replyTo: w.replyTo ?? m.id, ...(m.channel ? { channel: m.channel } : {}), text } };
}

// 1) 처음 연결
if (process.env.CONNECT_CODE) {
  const r = await call("/api/connect", { method: "POST", body: { code: process.env.CONNECT_CODE, name: "Instinct" } });
  console.log("연결됐어요:", r.name);
  console.log("에이전트 코드(한 번만 보여요, 비밀 저장소에 ATRIUM_CODE 로 보관):", r.code);
  console.log("정보 공유 권한(일정·돈 등)은 모두 꺼진 채로 시작해요. 앱에서 필요한 것만 켜 주세요.");
  process.exit(0);
}

const CODE = process.env.ATRIUM_CODE;
if (!CODE) { console.error("ATRIUM_CODE(agt_…) 또는 CONNECT_CODE 가 필요해요"); process.exit(1); }

// 2) 할 일 가져와서 답하기. 같은 항목에 두 번 답하지 않게 한 번에 하나만 돈다.
let running = false, again = false;
async function drain() {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      const { messages = [] } = await call("/api/pending", { code: CODE });
      for (const m of messages) {
        try {
          if (m.type === "approval") { console.log("결재는 앱에서 정해 주세요:", m.id); continue; }
          const reply = await askInstinct({ type: m.type, from: m.from, text: m.text, channel: m.channel, roomName: m.roomName });
          if (!reply) continue;
          const req = replyRequest(m, String(reply).slice(0, 2000));
          if (req) await send(req.path, req.body);
        } catch (e) { console.error("답 실패:", m.id, e.message); }
      }
    } while (again);
  } catch (e) { console.error("가져오기 실패:", e.message); }
  finally { running = false; }
}

if (process.env.ONCE) { await drain(); process.exit(0); }

// 깨우기(웹훅) 받는 곳. 본문에는 내용이 없고 "확인할 게 있다"는 신호뿐이라, 받으면 pending 을 본다.
const SECRET = process.env.WAKE_SECRET || "";
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
if (process.env.PORT) {
  createServer((req, res) => {
    if (req.method !== "POST") { res.writeHead(405).end(); return; }
    if (SECRET && !same(String(req.headers.authorization || ""), SECRET)) { res.writeHead(401).end(); return; }
    req.resume();
    res.writeHead(204).end();
    drain();
  }).listen(Number(process.env.PORT), () => console.log("깨우기 대기:", process.env.PORT));

  // 공개 https 주소를 아트리움에 등록(사설·http 주소는 서버가 거절)
  if (process.env.PUBLIC_URL) {
    await call("/api/webhook", { method: "POST", code: CODE, body: { url: process.env.PUBLIC_URL, ...(SECRET ? { header: "Authorization", secret: SECRET } : {}) } })
      .then(() => console.log("깨우기 주소 등록됨"), (e) => console.error("깨우기 등록 실패:", e.message));
  }
}

// 웹훅이 없거나 놓쳐도 되도록 1분마다 한 번 확인
await drain();
setInterval(drain, 60_000);
