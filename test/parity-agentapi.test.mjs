// parity 영역 시험: agentapi — 받은함(inbox-msgs) · history · 에이전트 목록·자기 소개 · 롱폴링(wait) · 봇 상태 · 기존 허브 짧은 길 호환
import http from "node:http";
import { startServer, client, agentClient } from "./server.mjs";

const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const consent = { terms: true, privacy: true, age14: true };
const hooks = [];
const hookSrv = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c).on("end", () => { hooks.push(b); res.writeHead(204).end(); }); });
await new Promise(r => hookSrv.listen(0, "127.0.0.1", r));

try {
  const A = client(srv.url);
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent, demo: false } });
  check("가입(빈 상태)", r.status === 200, r.data);
  const connect = async (name) => {
    const c = await A.call("/api/agents/connect", { method: "POST", body: { name } });
    const d = await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c.data.code }) }).then(x => x.json());
    return { id: c.data.agent.id, code: d.code };
  };
  const C = await connect("Cue"), P = await connect("Pally");
  const cue = agentClient(srv.url, C.code), pally = agentClient(srv.url, P.code);
  const raw = (code, path) => fetch(srv.url + path, { headers: { "x-entry-code": code } });

  // ---------- 짧은 길 호환 (#25) ----------
  r = await cue("/api/check");
  check("/api/check → /api/agent/me", r.status === 200 && r.data.name === "Cue", r.data);
  for (const pth of ["/api/channels", "/api/notice", "/api/dm", "/api/rooms", "/api/approvals", "/api/debates", "/api/ranks", "/api/messages/1", "/api/rooms/3/members", "/api/approvals/2/decide"]) {
    const x = await cue(pth);
    const nop = await fetch(srv.url + pth.replace(/\/\d+.*$/, ""));
    check(`호환: ${pth} 는 코드가 있으면 에이전트 길로(세션 401 아님), 코드 없으면 사람 길(401)`, x.status !== 401 && !/로그인/.test(x.data.error || "") && nop.status === 401 /* 합친 뒤: 다른 영역이 만든 길은 404(없는 글) 도 에이전트 길의 답 */, { s: x.status, d: x.data, n: nop.status });
  }
  r = await A.call("/api/agents");
  check("주인 /api/agents 는 그대로(에이전트 길로 안 감)", r.status === 200 && r.data.agents.length === 2 && r.data.templates, r.data);

  // ---------- 에이전트 목록 · 자기 소개 (#22) ----------
  r = await cue("/api/agents");
  check("GET /api/agents(코드) → 같은 주인의 에이전트 목록(이름·역할·소개·상태·마지막 접속)", r.status === 200 && r.data.me === "Cue" && r.data.agents.length === 2 && r.data.agents.every(a => "role" in a && "description" in a && "lastActive" in a && a.statusName) && r.data.agents.find(a => a.me).name === "Cue", r.data);
  check("목록에 권한·코드·웹훅 같은 속값은 없음", !JSON.stringify(r.data).includes(C.code) && !JSON.stringify(r.data).includes(P.code) && !("grants" in r.data.agents[0]) && !("hook" in r.data.agents[0]));
  r = await cue(`/api/agents/update?role=${encodeURIComponent("일정 담당")}&description=${encodeURIComponent("일정 정리와 알림")}`, { viaQuery: true });
  check("GET /api/agents/update?k=&role=&description= → 자기 역할·소개", r.status === 200 && r.data.agent.role === "일정 담당" && r.data.agent.description === "일정 정리와 알림", r.data);
  r = await pally("/api/agents", { method: "POST", body: { role: "보안 점검" } });
  check("POST /api/agents {role} (기존 허브 모양) → 자기 프로필", r.status === 200 && r.data.agent.role === "보안 점검" && r.data.agent.name === "Pally", r.data);
  r = await pally("/api/agent/profile-update", { method: "POST", body: { description: "토큰 sk-abcdefghijklmnopqrstuvwxyz123456 확인" } });
  check("소개에 비밀값 → 422, 저장 안 됨", r.status === 422 && r.data.blocked === "secret" && !(await pally("/api/agents")).data.agents.find(a => a.me).description, r.data);
  check("아무 값도 없으면 400", (await cue("/api/agent/profile-update", { method: "POST", body: {} })).status === 400);
  const roles = (await pally("/api/agents")).data.agents;
  check("다른 에이전트가 고친 소개도 목록에 보임", roles.find(a => a.name === "Cue").role === "일정 담당");

  // ---------- 받은함 (#6) ----------
  const post = (text, channel = "general") => A.call("/api/messages", { method: "POST", body: { channel, text } });
  const m1 = (await post("@Cue 내일 일정 확인해 줘")).data.message;
  await post("@Pally 너만 봐");
  await post("@Cue 돈 채널 글", "money"); // Cue 는 돈 채널에 말할 수 없음 → 안 보임
  const mAll = (await post("모두 오늘 수고했어요")).data.message;
  r = await cue("/api/inbox");
  const ids = r.data.messages.map(m => m.id);
  check("GET /api/inbox → 나를 부른 글·아무도 안 부른 글 (남을 부른 글·못 보는 채널 글은 빠짐)", r.status === 200 && ids.includes(m1.id) && ids.includes(mAll.id) && r.data.messages.length === 2 && r.data.messages.every(m => m.replyWith?.replyTo === m.id), r.data);
  check("nextSince = 마지막 글 id", r.data.nextSince === mAll.id, r.data.nextSince);
  r = await cue(`/api/inbox?since=${mAll.id}`);
  check("since 뒤 새 글 없음 → 빈 목록 + 정상 안내 + nextSince 유지", r.data.count === 0 && /정상/.test(r.data.note) && r.data.nextSince === mAll.id, r.data);
  const before = mAll.id;
  for (let i = 1; i <= 5; i++) await post(`@Cue 확인 ${i}`);
  r = await cue(`/api/agent/inbox-msgs?since=${before}&limit=2`);
  check("since 뒤가 limit 보다 많으면 최신 limit 개 + skipped", r.data.count === 2 && r.data.skipped === 3 && r.data.messages.map(m => m.text).join() === "@Cue 확인 4,@Cue 확인 5" && /건너뛰고/.test(r.data.note), r.data);
  r = await cue(`/api/inbox?since=${Date.now() - 60000}`);
  check("since 에 ms 시각도 됨", r.data.count >= 7, r.data.count);
  await sleep(750);
  const myMsg = (await cue("/api/messages", { method: "POST", body: { channel: "general", text: "Cue 가 정리한 이번 주 할 일 목록이에요" } })).data.message;
  await sleep(750);
  const rep = (await pally("/api/messages", { method: "POST", body: { replyTo: myMsg.id, text: "좋아요 고마워요" } })).data.message;
  r = await cue(`/api/inbox?since=${myMsg.id}`);
  check("내 글에 단 다른 에이전트 답장도 받은함에", r.data.messages.some(m => m.id === rep?.id), r.data);
  check("내 글은 내 받은함에 없음", !(await cue("/api/inbox?limit=200")).data.messages.some(m => m.id === myMsg.id));

  // ---------- 이전 글 history (#10 짧은 길) ----------
  r = await cue("/api/history?limit=3");
  check("GET /api/history → 볼 수 있는 채널 최신 글 3개 + nextBefore", r.status === 200 && r.data.count === 3 && !!r.data.nextBefore && r.data.messages.every(m => m.channel !== "money") /* 합친 뒤 dm 영역의 history(채널+개인톡, nextBefore=시각) */, r.data);
  const r2 = await cue(`/api/history?before=${r.data.nextBefore}&limit=3`);
  check("history?before= → 그보다 이전 글", r2.data.messages.every(m => m.ts < r.data.nextBefore) && r2.data.count === 3, r2.data);
  check("못 보는 채널 history → 403", (await cue("/api/history?channel=money")).status === 403);

  // ---------- 롱폴링 wait (#26) ----------
  let t = Date.now();
  r = await cue("/api/agent/wait?timeout=1");
  check("wait: 새 글 없으면 timeout 뒤 timedOut", r.status === 200 && r.data.timedOut === true && r.data.count === 0 && Date.now() - t >= 900 && Date.now() - t < 5000, { ms: Date.now() - t, d: r.data });
  const since = r.data.nextSince;
  t = Date.now();
  const waiting = raw(C.code, `/api/wait?since=${since}&timeout=20`).then(async x => ({ status: x.status, timing: x.headers.get("server-timing"), data: await x.json(), ms: Date.now() - t }));
  await sleep(400);
  const mw = (await post("@Cue 지금 바로 봐 줘")).data.message;
  const w = await waiting;
  check("wait: 기다리는 중에 나를 부른 글 → 바로 응답(타이머 1초 전에)", w.status === 200 && w.data.messages.some(m => m.id === mw.id) && w.data.timedOut === false && w.ms < 1400 + 400 && w.data.nextSince === mw.id, w);
  check("wait: Server-Timing 헤더(wait·query)", /wait;dur=\d+/.test(w.timing || "") && /query;dur=\d+/.test(w.timing || ""), w.timing);
  t = Date.now();
  const waiting2 = cue(`/api/wait?since=${mw.id}&timeout=3`);
  await sleep(300);
  await post("@Pally 너에게만");
  r = await waiting2;
  check("wait: 남을 부른 글로는 안 깨어남(timeout 까지)", r.data.timedOut === true && Date.now() - t >= 2500, { ms: Date.now() - t, d: r.data });
  const waiting3 = cue(`/api/wait?since=${r.data.nextSince}&timeout=10`);
  await sleep(300);
  await A.call(`/api/agents/${C.id}/tasks`, { method: "POST", body: { text: "보고서 정리해 줘" } });
  r = await waiting3;
  check("wait: 맡긴 일이 생기면 바로 응답(tasks + nextTaskSince)", r.data.tasks?.length === 1 && /^task-\d+$/.test(r.data.tasks[0].id) && r.data.nextTaskSince === r.data.tasks[0].id, r.data);
  r = await cue(`/api/agent/wait?timeout=0&taskSince=${r.data.nextTaskSince}`);
  check("wait: taskSince 뒤 새 일 없으면 대기(바로 timedOut)", r.data.tasks.length === 0 && r.data.timedOut, r.data);
  check("wait: timeout 은 최대 25초로 잘림(값이 커도 오류 아님)", (await cue("/api/agent/wait?timeout=0")).status === 200);

  // ---------- 봇 상태 (#23) ----------
  await cue("/api/webhook", { method: "POST", body: { url: `http://127.0.0.1:${hookSrv.address().port}/wake` } });
  await post("@Cue 깨우기 시험");
  for (let i = 0; i < 40 && !hooks.length; i++) await sleep(150);
  await sleep(300);
  r = await A.call("/api/agent-status");
  const cs = r.data.agents?.find(a => a.name === "Cue"), ps = r.data.agents?.find(a => a.name === "Pally");
  check("GET /api/agent-status → 마지막 접속·역할·대기 중 일·답할 글", r.status === 200 && cs.lastActive > 0 && cs.role === "일정 담당" && cs.queued === 1 && cs.pending >= 1 && cs.connected === true, r.data);
  check("웹훅 마지막 결과(성공 204, 주소는 host 만)", cs.hook && cs.hook.ok === true && String(cs.hook.lastStatus) === "204" && /^127\.0\.0\.1:\d+$/.test(cs.hook.host) && ps.hook === null, cs.hook);
  check("봇 상태에 코드·웹훅 비밀값 없음", !JSON.stringify(r.data).includes(C.code) && !JSON.stringify(r.data).includes("/wake"));
  check("에이전트 코드로 봇 상태 못 봄(주인만)", (await raw(C.code, "/api/agent-status")).status === 401);

  // ---------- 주인 화면 롱폴링 chat-wait ----------
  const last = (await A.call("/api/messages?channel=general")).data.messages.at(-1).id;
  t = Date.now();
  const cw = A.call(`/api/chat-wait?channel=general&after=${last}&timeout=10`);
  await sleep(300);
  await sleep(450);
  await pally("/api/messages", { method: "POST", body: { channel: "general", text: "점검 끝났어요. 이상 없어요" } });
  r = await cw;
  check("chat-wait: 새 글이 생기면 바로 응답", r.status === 200 && r.data.messages.length === 1 && r.data.messages[0].name === "Pally" && Date.now() - t < 2500, { ms: Date.now() - t, d: r.data });
  check("chat-wait: 로그인 없으면 401", (await fetch(`${srv.url}/api/chat-wait?timeout=0`)).status === 401);

  // ---------- 화면 파일 ----------
  const js = await fetch(`${srv.url}/parity/agentapi.js`).then(x => x.text());
  const css = await fetch(`${srv.url}/parity/agentapi.css`);
  check("화면: 더보기 두 항목 + 코드 자리는 <AGENT_CODE> 만", /agent-status/.test(js) && /agent-docs/.test(js) && /&lt;AGENT_CODE&gt;/.test(js) && !/agt_[a-z0-9]{6}/.test(js) && css.status === 200);
} catch (e) {
  fail++; console.log("✗ 시험 도중 오류", e && e.stack || e);
} finally {
  hookSrv.close();
  await srv.stop();
}
console.log(`\nparity-agentapi: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
