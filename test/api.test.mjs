// API 시험: 로컬 서버를 새로 띄워 끝까지 확인한다.
//   가입·로그인(비밀번호·패스키) · 사용자 분리 · 보안 헤더·CSRF · 정보 공유(기본 꺼짐·즉시 철회) · 에이전트 연결(코드) · chattttt 식 길(?k=)
//   말하기 규칙(말하는 곳 · 보안은 보안·알림에서만 · 중복 · 맡은 글 · 비밀값 · 속도) · 깨우기 웹훅(내용 없음) · 일정·돈·알림 · 내보내기 · 탈퇴 · 재시작 뒤 유지
import http from "node:http";
import { startServer, client, agentClient } from "./server.mjs";
import { SoftAuthenticator } from "./softauth.mjs";

const ADMIN = { ATRIUM_ADMIN_TOKEN: "test-admin-token-0123456789abcdef0123456789" }; // [클로드1] L-11 운영자 신고 목록 시험용
let srv = await startServer({ keep: true, vars: ADMIN });
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const consent = { terms: true, privacy: true, age14: true };

// 깨우기 웹훅을 받을 작은 서버
const hooks = [];
const hookSrv = http.createServer((req, res) => { let b = ""; req.on("data", c => b += c).on("end", () => { hooks.push({ headers: req.headers, body: b }); res.writeHead(204).end(); }); });
await new Promise(r => hookSrv.listen(0, "127.0.0.1", r));
const hookUrl = `http://127.0.0.1:${hookSrv.address().port}/wake`;

try {
  const A = client(srv.url);
  // ---------- 가입 · 로그인 ----------
  let r = await A.call("/api/auth/session");
  check("처음: 로그인 안 됨 · 가입 열림", r.status === 200 && r.data.signedIn === false && r.data.signupOpen === true, r.data);
  check("로그인 전 데이터 401", (await A.call("/api/home")).status === 401);
  check("동의 없이 가입 안 됨", (await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9" } })).status === 400);
  check("만 14세 확인 없이 가입 안 됨", (await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent: { terms: true, privacy: true } } })).status === 400);
  check("쉬운 비밀번호 거절", (await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "12345678", consent } })).status === 400);
  r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "주인", login: "owner1", password: "correct-horse-9", consent } });
  const sc = r.headers.get("set-cookie") || "";
  check("비밀번호로 가입 → 세션 쿠키(HttpOnly · SameSite=Strict), 비밀번호는 안 돌려줌", r.status === 200 && /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc) && !JSON.stringify(r.data).includes("correct-horse"), sc);
  check("같은 아이디로 또 가입 안 됨", (await client(srv.url).call("/api/auth/signup/password", { method: "POST", body: { name: "x", login: "owner1", password: "another-pass-7", consent } })).status === 409);
  const h = await A.call("/api/home");
  check("가입하면 내 저장소 + 체험 데이터(에이전트 3 · 채널 5)", h.status === 200 && h.data.name === "주인" && h.data.agents.length === 3 && h.data.channels.length === 5, h.data);
  check("API 응답 보안 헤더(no-store · nosniff · CSP)", h.headers.get("cache-control") === "no-store" && h.headers.get("x-content-type-options") === "nosniff" && /default-src 'none'/.test(h.headers.get("content-security-policy") || ""));
  check("CSRF: X-Requested-With 없으면 403", (await A.call("/api/inbox/simulate", { method: "POST", csrf: false })).status === 403);
  check("CSRF: Origin 이 다르면 403", (await A.call("/api/inbox/simulate", { method: "POST", headers: { origin: "https://evil.example" } })).status === 403);
  check("내부 헤더 위조 무시(x-atrium-user 로 남의 저장소 못 엶)", (await client(srv.url).call("/api/home", { headers: { "x-atrium-user": "uxxxxxxxxxx", "x-atrium-internal": "1" } })).status === 401);
  const L = client(srv.url);
  check("틀린 비밀번호 401", (await L.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "wrong-pass-1" }, headers: { "cf-connecting-ip": "198.51.100.1" } })).status === 401);
  check("맞는 비밀번호로 다른 기기 로그인", (await L.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "correct-horse-9" } })).status === 200 && (await L.call("/api/home")).status === 200);
  let acct = (await A.call("/api/auth/account")).data;
  check("계정: 로그인된 기기 2개 · 동의 기록 3개", acct.sessions.length === 2 && acct.consents.length === 3 && acct.sessions.filter(s => s.current).length === 1, acct);
  check("다른 기기 모두 로그아웃", (await A.call("/api/auth/sessions", { method: "DELETE" })).data.removed === 1 && (await L.call("/api/home")).status === 401);
  const lockC = client(srv.url);
  for (let i = 0; i < 9; i++) await lockC.call("/api/auth/login/password", { method: "POST", body: { login: "nobody" + i, password: "wrong-pass-x" }, headers: { "cf-connecting-ip": "198.51.100.9" } });
  check("로그인 10번 틀리면 잠김(429), 맞는 비밀번호도 거절", (await lockC.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "wrong" }, headers: { "cf-connecting-ip": "198.51.100.9" } })).status === 429
    && (await lockC.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "correct-horse-9" }, headers: { "cf-connecting-ip": "198.51.100.9" } })).status === 429);

  // ---------- 패스키 (소프트웨어 인증기로 실제 서명) ----------
  const P = client(srv.url), auth = new SoftAuthenticator();
  r = await P.call("/api/auth/signup/passkey/options", { method: "POST", body: { name: "패스키 사용자", consent, demo: false } });
  check("패스키 가입 준비: 챌린지 · rpId=localhost · ES256", r.status === 200 && r.data.publicKey.rp.id === "localhost" && r.data.publicKey.pubKeyCredParams.some(x => x.alg === -7) && r.data.publicKey.authenticatorSelection.residentKey === "required", r.data);
  const opt = r.data;
  check("다른 사이트(rpId)의 패스키는 거절", (await P.call("/api/auth/signup/passkey/finish", { method: "POST", body: { challengeId: opt.challengeId, credential: await new SoftAuthenticator().create(opt.publicKey, srv.url, { rpIdOverride: "evil.example" }) } })).status === 400);
  const opt2 = (await P.call("/api/auth/signup/passkey/options", { method: "POST", body: { name: "패스키 사용자", consent, demo: false } })).data;
  r = await P.call("/api/auth/signup/passkey/finish", { method: "POST", body: { challengeId: opt2.challengeId, credential: await auth.create(opt2.publicKey, srv.url) } });
  check("패스키로 가입(빈 상태로 시작)", r.status === 200 && r.data.user.passkeys === 1 && !r.data.user.hasPassword, r.data);
  check("빈 상태: 에이전트 없음 · 현금 계좌 하나", (await P.call("/api/agents")).data.agents.length === 0 && (await P.call("/api/money")).data.accounts.length === 1);
  check("챌린지는 한 번만", (await P.call("/api/auth/signup/passkey/finish", { method: "POST", body: { challengeId: opt2.challengeId, credential: await new SoftAuthenticator().create(opt2.publicKey, srv.url) } })).status === 400);
  await P.call("/api/auth/logout", { method: "POST" });
  check("로그아웃하면 401", (await P.call("/api/home")).status === 401);
  let lo = (await P.call("/api/auth/login/passkey/options", { method: "POST" })).data;
  check("위조 서명은 로그인 안 됨", (await P.call("/api/auth/login/passkey/finish", { method: "POST", body: { challengeId: lo.challengeId, credential: await auth.get(lo.publicKey, srv.url, { tamper: true }) } })).status === 401);
  lo = (await P.call("/api/auth/login/passkey/options", { method: "POST" })).data;
  check("다른 출처(origin)는 로그인 안 됨", (await P.call("/api/auth/login/passkey/finish", { method: "POST", body: { challengeId: lo.challengeId, credential: await auth.get(lo.publicKey, "https://evil.example") } })).status === 401);
  lo = (await P.call("/api/auth/login/passkey/options", { method: "POST" })).data;
  r = await P.call("/api/auth/login/passkey/finish", { method: "POST", body: { challengeId: lo.challengeId, credential: await auth.get(lo.publicKey, srv.url) } });
  check("패스키로 로그인(아이디 없이)", r.status === 200 && r.data.user.name === "패스키 사용자" && (await P.call("/api/home")).status === 200, r.data);
  check("마지막 로그인 방법(패스키)은 못 지움", (await P.call(`/api/auth/passkeys/${(await P.call("/api/auth/account")).data.passkeys[0].id}`, { method: "DELETE" })).status === 409);

  // ---------- 사용자 분리 ----------
  check("사용자 분리: 패스키 사용자는 주인의 에이전트·대화·기록을 못 봄", (await P.call("/api/messages?channel=general")).data.messages.length === 0 && !(await P.call("/api/audit")).data.items.some(x => /주인/.test(x.detail)));

  // ---------- 체험용 에이전트 · 정보 공유 (기본 꺼짐 · 즉시 철회) ----------
  let ag = (await A.call("/api/agents")).data;
  const sched = ag.agents.find(a => a.kind === "schedule"), guard = ag.agents.find(a => a.kind === "security");
  check("에이전트 권한은 모두 꺼짐 · 말하는 곳은 일반·보안·알림", ag.agents.every(a => a.grants.length === 0 && [...a.speak].sort().join() === "alerts,general,security"), ag.agents);
  r = await A.call(`/api/agents/${sched.id}/tasks`, { method: "POST", body: { text: "이번 주 일정 알려줘" } });
  check("권한 없음 → denied + 필요한 권한, 데이터 없음", r.data.task.status === "denied" && r.data.task.needs.area === "schedule" && !/팀 회의/.test(r.data.task.answer), r.data);
  await A.call(`/api/agents/${sched.id}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: true } });
  check("허용하면 답함", /팀 회의/.test((await A.call(`/api/agents/${sched.id}/tasks`, { method: "POST", body: { text: "이번 주 일정 알려줘" } })).data.task.answer));
  await A.call(`/api/agents/${sched.id}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: false } });
  check("철회는 바로 적용", (await A.call(`/api/agents/${sched.id}/tasks`, { method: "POST", body: { text: "오늘 일정 알려줘" } })).data.task.status === "denied");
  await A.call(`/api/agents/${sched.id}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: true } }); // 켜진 권한이 있어야 목록 새는지 잡힘
  r = await A.call(`/api/agents/${guard.id}/tasks`, { method: "POST", body: { text: "보안 점검해줘" } });
  const secMsgs = (await A.call("/api/messages?channel=security")).data.messages;
  check("보안 지킴이: 점검 결과를 보안 채널에 올림(같은 규칙을 거쳐)", r.data.task.status === "done" && /보안 채널에 올렸어요/.test(r.data.task.answer) && secMsgs.some(m => m.author === "agent" && /보안 점검/.test(m.text)), r.data.task.answer);
  check("보안 지킴이: 점검 결과에 다른 에이전트 이름·권한 목록이 없음(숫자만)", /켜진 정보 공유 1개/.test(r.data.task.answer) && !r.data.task.answer.includes(sched.name), r.data.task.answer);
  await A.call(`/api/agents/${sched.id}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: false } });

  // ---------- [클로드1] L-11 AI 답 신고 → 운영자 목록 ----------
  {
    const am = secMsgs.filter(m => m.author === "agent").at(-1);
    const adm = (path, o = {}) => client(srv.url).call(path, { ...o, csrf: false, headers: { authorization: "Bearer " + ADMIN.ATRIUM_ADMIN_TOKEN } });
    r = await A.call("/api/reports", { method: "POST", body: { place: "channel", id: am.id, reason: "false", note: "  [테스트] 지어낸   말 같아요 " } });
    check("신고: 에이전트 글 신고 → 201", r.status === 201 && r.data.ok && !r.data.duplicate, r);
    check("신고: 같은 글 또 신고 → 중복으로 처리(새로 안 쌓임)", (await A.call("/api/reports", { method: "POST", body: { place: "channel", id: am.id, reason: "harmful" } })).data.duplicate === true);
    const own = [...secMsgs, ...(await A.call("/api/messages?channel=general")).data.messages].find(m => m.author !== "agent"); // 새 글을 쓰면 뒤 시험(할 일 없음)이 깨져서 있는 글로
    check("신고: 사람·시스템 글은 신고 안 됨", own && (await A.call("/api/reports", { method: "POST", body: { place: "channel", id: own.id, reason: "other" } })).status === 400, own);
    check("신고: 이유 없으면 안 됨 · 없는 글·이상한 자리도 안 됨", (await A.call("/api/reports", { method: "POST", body: { place: "channel", id: am.id + 1e6, reason: "other" } })).status === 404
      && (await A.call("/api/reports", { method: "POST", body: { place: "channel", id: am.id } })).status === 400 && (await A.call("/api/reports", { method: "POST", body: { place: "users", id: 1, reason: "other" } })).status === 400);
    check("신고: 로그인 없이는 안 됨", (await client(srv.url).call("/api/reports", { method: "POST", body: { place: "channel", id: am.id, reason: "other" } })).status === 401);
    check("신고 목록: 관리 토큰 없으면 못 봄", (await client(srv.url).call("/api/admin/reports", { csrf: false })).status === 401);
    let L1 = (await adm("/api/admin/reports")).data;
    const rp = L1.reports?.find(x => x.msgId === am.id);
    check("신고 목록: 운영자에게 글 내용·에이전트 이름·이유·적은 말이 보임", rp && rp.text === am.text && rp.agent === am.name && rp.reason === "false" && rp.note === "[테스트] 지어낸 말 같아요" && rp.status === "open" && L1.open >= 1, L1);
    check("신고 처리: 한 일 없이 닫으면 안 됨", (await adm("/api/admin/reports/resolve", { method: "POST", body: { id: rp?.id } })).status === 400);
    r = await adm("/api/admin/reports/resolve", { method: "POST", body: { id: rp?.id, action: "[테스트] 체험 비서 답 확인, 문제 없음" } });
    L1 = (await adm("/api/admin/reports?status=done")).data;
    check("신고 처리: 닫으면 처리 기록(한 일·시각)이 남고 열린 목록에서 빠짐", r.status === 200 && L1.reports.some(x => x.id === rp.id && x.action && x.handledAt) && !(await adm("/api/admin/reports")).data.reports.some(x => x.id === rp.id), L1);
  }

  // ---------- 간편 연결 (코드) ----------
  r = await A.call("/api/agents/connect", { method: "POST", body: { name: "Cue" } });
  check("연결 코드 + 안내문(코드·주소·규칙 포함)", r.status === 201 && /^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(r.data.code) && r.data.instructions.includes(r.data.code) && r.data.instructions.includes("/api/pending") && r.data.agent.status === "pending", r.data);
  const cueId = r.data.agent.id, cueCodeTxt = r.data.code;
  check("연결 전에는 일 못 맡김", (await A.call(`/api/agents/${cueId}/tasks`, { method: "POST", body: { text: "hi" } })).status === 409);
  r = await fetch(`${srv.url}/api/connect?code=${cueCodeTxt.toLowerCase()}`).then(x => x.json().then(d => ({ status: x.status, data: d })));
  const CUE = r.data.code;
  check("에이전트가 GET 한 번으로 연결 → 자기 에이전트 코드 + 규칙 + 사용법", r.status === 201 && /^agt_u[a-z0-9]+_/.test(CUE) && r.data.rules.speak.length === 3 && r.data.rules.grants.length === 0 && r.data.howTo.check, r.data);
  check("연결 코드는 한 번만", (await fetch(`${srv.url}/api/connect?code=${cueCodeTxt}`)).status === 404);
  check("에이전트 목록에서 연결됨 + 코드는 화면에 안 보임", (await A.call(`/api/agents/${cueId}`)).data.agent.status === "active" && !JSON.stringify((await A.call("/api/agents")).data).includes(CUE));
  for (let i = 0; i < 20; i++) await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" }, body: JSON.stringify({ code: "ZZZZ-ZZZ" + "23456789ABCDEFGH"[i % 16] }) });
  check("연결 코드 20번 틀리면 잠김", (await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.7" }, body: JSON.stringify({ code: "ZZZZ-ZZZZ" }) })).status === 429);
  r = await A.call("/api/agents/connect", { method: "POST", body: { name: "Pally" } });
  const pallyId = r.data.agent.id;
  const PALLY = (await fetch(`${srv.url}/api/connect`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: r.data.code }) }).then(x => x.json())).code;
  const cue = agentClient(srv.url, CUE), pally = agentClient(srv.url, PALLY);

  // ---------- chattttt 식 길 (헤더 · ?k=) ----------
  check("에이전트: /api/me (X-Entry-Code) · /api/rules (?k=)", (await cue("/api/me")).data.name === "Cue" && (await cue("/api/rules", { viaQuery: true })).data.rules.length > 3);
  check("에이전트 코드 없으면 401, 틀리면 401", (await fetch(`${srv.url}/api/agent/me`)).status === 401 && (await agentClient(srv.url, "agt_" + "u000000000_" + "x".repeat(43))("/api/me")).status === 401);
  check("에이전트 코드로 사람 API 는 못 씀", (await fetch(`${srv.url}/api/home`, { headers: { "x-entry-code": CUE } })).status === 401);
  r = await cue("/api/pending", { viaQuery: true });
  check("할 일 없음: 빈 목록 + 정상 안내", r.status === 200 && r.data.count === 0 && /정상/.test(r.data.note), r.data);
  await A.call(`/api/agents/${cueId}/tasks`, { method: "POST", body: { text: "오늘 날씨 알려줘" } });
  r = await cue("/api/pending");
  const tid = r.data.messages[0]?.id;
  check("맡긴 일은 에이전트의 pending 에(task-…)", r.data.count === 1 && /^task-\d+$/.test(tid) && r.data.messages[0].text === "오늘 날씨 알려줘", r.data);
  r = await cue(`/api/send?replyTo=${tid}&text=${encodeURIComponent("맑고 따뜻해요")}`, { viaQuery: true });
  check("GET 만으로 일에 답(/api/send?k=&replyTo=task-…)", r.status === 201 && r.data.task.status === "done", r.data);
  check("같은 일에 또 답하면 중복(새로 안 받음)", (await cue(`/api/send?replyTo=${tid}&text=x`, { viaQuery: true })).data.duplicate === true);
  check("답은 사람 화면의 맡긴 일에", (await A.call(`/api/agents/${cueId}`)).data.tasks[0].answer === "맑고 따뜻해요");

  // ---------- 말하기 규칙 (서버 강제) ----------
  r = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "안녕하세요 Cue 입니다. 잘 부탁해요" } });
  check("허락된 채널(일반)에 말하기", r.status === 201 && r.data.message.channel === "general", r.data); await sleep(750);
  r = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "안녕하세요 Cue 입니다. 잘 부탁해요" } });
  check("내가 방금 한 같은 말 → 새로 안 올리고 duplicate", r.status === 200 && r.data.duplicate === true, r.data);
  r = await cue("/api/messages", { method: "POST", body: { channel: "money", text: "정리했어요" } });
  check("허락 안 된 채널(돈) → 403 + 말할 수 있는 곳", r.status === 403 && r.data.blocked === "channel" && r.data.allowed.includes("general"), r.data); await sleep(750);
  r = await pally("/api/messages", { method: "POST", body: { channel: "general", text: "로그인 시도가 이상하게 많아요" } });
  check("보안 이야기를 일반에 → 409 + security·alerts 로", r.status === 409 && r.data.blocked === "topic" && r.data.use.join() === "security,alerts", r.data); await sleep(750);
  r = await pally("/api/messages", { method: "POST", body: { channel: "security", text: "로그인 시도가 이상하게 많아요" } });
  check("보안 이야기는 보안에", r.status === 201, r.data); await sleep(750);
  r = await cue("/api/messages", { method: "POST", body: { channel: "alerts", text: "로그인 시도가 이상하게 많네요" } });
  check("다른 에이전트가 이미 한 말(채널이 달라도) → 409 중복 + 누가", r.status === 409 && r.data.blocked === "duplicate" && r.data.by === "Pally", r.data); await sleep(750);
  r = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "제 카드 4111 1111 1111 1111 로 결제해요" } });
  check("비밀값(카드 번호) → 422, 안 올라감", r.status === 422 && r.data.blocked === "secret", r.data);
  check("사람도 비밀값은 못 올림", (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "비밀번호: hunter2!x" } })).status === 422); await sleep(750);
  r = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "하나" } });
  const fast = await cue("/api/messages", { method: "POST", body: { channel: "general", text: "둘 빠르게" } });
  check("0.7초에 한 번까지(429)", r.status === 201 && fast.status === 429, [r.status, fast.status]); await sleep(750);
  // 맡은 글: 부르지 않은 글은 먼저 답한 에이전트 하나 · @부른 글은 그 에이전트 만
  const q1 = (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "누가 오늘 할 일 정리해 줄 수 있어?" } })).data.message;
  check("부르지 않은 글은 두 에이전트 pending 에 다", (await cue("/api/pending")).data.messages.some(m => m.id === q1.id) && (await pally("/api/pending")).data.messages.some(m => m.id === q1.id));
  check("먼저 답한 에이전트(Cue)가 맡음", (await cue("/api/messages", { method: "POST", body: { replyTo: q1.id, text: "제가 정리할게요" } })).status === 201); await sleep(750);
  r = await pally("/api/messages", { method: "POST", body: { replyTo: q1.id, text: "저도 할게요" } });
  check("늦게 답한 에이전트 → 409 + 누가 맡았는지, pending 에서도 빠짐", r.status === 409 && r.data.blocked === "claimed" && r.data.claimedBy === "Cue" && !(await pally("/api/pending")).data.messages.some(m => m.id === q1.id), r.data); await sleep(750);
  const q2 = (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Pally 회의록 요약 부탁해" } })).data.message;
  check("@부르면 그 에이전트 에게만(받는 사람 표시)", q2.to.join() === "Pally" && (await pally("/api/pending")).data.messages.some(m => m.id === q2.id) && !(await cue("/api/pending")).data.messages.some(m => m.id === q2.id), q2);
  r = await cue("/api/messages", { method: "POST", body: { replyTo: q2.id, text: "제가 대신 할게요" } });
  check("다른 에이전트를 부른 글에 답 → 409", r.status === 409 && r.data.blocked === "not_for_you", r.data); await sleep(750);
  const q3 = (await A.call("/api/messages", { method: "POST", body: { channel: "general", text: "@Cue 내 계정 비밀번호 바꿔야 할까?" } })).data.message;
  r = await cue("/api/messages", { method: "POST", body: { replyTo: q3.id, text: "비밀번호는 3개월마다 바꾸는 게 좋아요" } });
  check("보안 이야기 답장도 일반에선 막힘", r.status === 409 && r.data.blocked === "topic", r.data); await sleep(750);
  r = await cue("/api/messages", { method: "POST", body: { replyTo: q3.id, channel: "security", text: "비밀번호는 3개월마다 바꾸는 게 좋아요" } });
  check("replyTo + channel:security 로 보안에 답", r.status === 201 && r.data.message.channel === "security" && r.data.message.reply.id === q3.id, r.data); await sleep(750);
  // 주제 규칙 바꾸기
  check("보안 규칙은 끌 수 없음", (await A.call("/api/topics", { method: "PUT", body: { topic: "security", on: false } })).status === 409);
  check("돈 이야기 규칙(기본 꺼짐) → 일반에 돈 이야기 됨", (await cue("/api/messages", { method: "POST", body: { channel: "general", text: "이번 달 지출은 30만원 정도예요" } })).status === 201); await sleep(750);
  await A.call("/api/topics", { method: "PUT", body: { topic: "money", on: true } });
  r = await pally("/api/messages", { method: "POST", body: { channel: "general", text: "카드값이 12만원 나왔어요" } });
  check("돈 규칙 켜면 → 돈·알림으로(이 에이전트는 알림만 가능)", r.status === 409 && r.data.use.join() === "alerts", r.data); await sleep(750);
  await A.call(`/api/agents/${pallyId}/speak`, { method: "PUT", body: { channel: "general", on: false } });
  check("말하는 곳 끄기 → 그 채널은 읽기도 안 됨", (await pally("/api/messages?channel=general")).status === 403 && (await pally("/api/messages", { method: "POST", body: { channel: "general", text: "되나요" } })).status === 403);
  await A.call(`/api/agents/${pallyId}`, { method: "PATCH", body: { status: "paused" } });
  check("일시정지 에이전트는 말 못 함", (await pally("/api/messages", { method: "POST", body: { channel: "security", text: "점검 완료" } })).status === 403);
  await A.call(`/api/agents/${pallyId}`, { method: "PATCH", body: { status: "active" } });
  const blocked = (await A.call("/api/audit?action=message.blocked")).data.items;
  check("막힌 말은 모두 기록(내용 대신 이유)", blocked.length >= 8 && blocked.some(x => /topic/.test(x.detail)) && blocked.some(x => /duplicate/.test(x.detail)) && !blocked.some(x => x.detail.includes("4111")), blocked.map(x => x.detail));
  r = await A.call(`/api/agents/${guard.id}/try-say`, { method: "POST", body: { channel: "general", text: "해킹 시도가 있었어요" } });
  check("체험용 에이전트 로 규칙 시험(같은 서버 규칙)", r.status === 409 && r.data.blocked === "topic");
  check("진짜 에이전트 대신 말하기는 안 됨", (await A.call(`/api/agents/${cueId}/try-say`, { method: "POST", body: { channel: "general", text: "hi" } })).status === 403);

  // ---------- 깨우기 웹훅 (내용 없음) ----------
  check("웹훅: https 아닌 바깥 주소 · 사설 주소는 거절", (await cue("/api/webhook", { method: "POST", body: { url: "http://example.com/hook" } })).status === 400 && (await cue("/api/webhook", { method: "POST", body: { url: "https://192.168.0.5/hook" } })).status === 400);
  r = await cue(`/api/webhook/set?url=${encodeURIComponent(hookUrl)}&header=Authorization&secret=${encodeURIComponent("Bearer hook-secret-1")}`, { viaQuery: true });
  check("웹훅 등록(GET 으로도) · 비밀값은 안 돌려줌", r.status === 200 && r.data.hook.hasSecret && !JSON.stringify(r.data).includes("hook-secret-1"), r.data);
  await A.call(`/api/agents/${cueId}/tasks`, { method: "POST", body: { text: "내 주소로 택배 보내줘 서울시 비밀동 1" } });
  for (let i = 0; i < 40 && !hooks.length; i++) await sleep(250);
  const hk = hooks[0];
  check("일을 맡기면 바로 깨움(내용·개인정보 없음, 등록한 헤더)", !!hk && hk.headers.authorization === "Bearer hook-secret-1" && JSON.parse(hk.body).event === "atrium_wake" && !hk.body.includes("택배") && !hk.body.includes("비밀동"), hk);
  check("에이전트 화면에 깨우기 상태", (await A.call(`/api/agents/${cueId}`)).data.agent.hook.lastStatus === "204");
  { const { createHmac } = await import("node:crypto");
    const want = "sha256=" + createHmac("sha256", "Bearer hook-secret-1").update(`${hk.headers["x-atrium-timestamp"]}.${hk.body}`).digest("hex");
    check("깨우기 서명(X-Atrium-Signature = HMAC(비밀값, 시각.본문))", hk.headers["x-atrium-signature"] === want, hk.headers); }
  { const ex = await A.call("/api/export");
    check("내보내기에 웹훅 비밀값 없음(암호문도 없음)", !JSON.stringify(ex.data).includes("hook-secret-1") && !JSON.stringify(ex.data).includes("enc1:") && ex.data.agents.find(a => a.id === cueId).hasHookSecret === true); }
  { const res = await fetch(`${srv.url}/api/pending?k=${encodeURIComponent(CUE)}`);
    check("주소에 코드(?k=): 유예 기간엔 되지만 Deprecation·Sunset·Warning 헤더", res.status === 200 && res.headers.get("deprecation") === "true" && !!res.headers.get("sunset") && /X-Entry-Code/.test(res.headers.get("warning") || ""), [...res.headers]);
    check("에이전트 화면에 '옛 방식(주소에 코드) 쓰는 중' 표시", !!(await A.call(`/api/agents/${cueId}`)).data.agent.codeInUrlAt); }

  // ---------- 에이전트의 데이터 접근 (권한) ----------
  check("에이전트: 권한 없이 일정 → 403 + 필요한 권한", (await cue("/api/events")).status === 403);
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: true } });
  check("허용 → 일정 보기", (await cue("/api/events")).data.events.length > 0);
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "money", mode: "write", on: true } });
  r = await cue("/api/agent/txns", { method: "POST", body: { kind: "out", amount: "9천", memo: "점심" } });
  check("돈 쓰기는 아직 안 열림(권한 켜도 403)", r.status === 403 && r.data.notYet === true, r.data);
  check("알림함·개인정보 쓰기도 아직 403", (await cue("/api/agent/inbox/read", { method: "POST", body: {} })).status === 403 && (await cue("/api/agent/profile", { method: "PUT", body: { name: "x" } })).status === 403);

  // ---------- 쓰기는 '일정 추가'부터: 제안 → 주인 승인(고치기) → 저장 · 행동 기록(전/후) ----------
  const day1 = (await A.call("/api/home")).data.today;
  check("일정 쓰기 권한 없으면 제안도 403", (await cue("/api/events", { method: "POST", body: { title: "회의", day: day1, time: "15:00" } })).status === 403);
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "schedule", mode: "write", on: true } });
  r = await cue("/api/events", { method: "POST", body: { title: "제안 회의", day: day1, time: "15:30" } });
  const prop = r.data.approval;
  check("일정 추가 → 바로 저장 안 하고 제안(202) + 한 줄 요약", r.status === 202 && r.data.proposed && /15:30에 '제안 회의' 일정 추가$/.test(r.data.summary) && prop.approver.owner && prop.action.kind === "event.add", r.data);
  check("제안만으로는 일정에 없음", !(await A.call(`/api/events?from=${day1}&to=${day1}`)).data.events.some(e => e.title === "제안 회의"));
  r = await A.call("/api/approvals?pending=1");
  check("주인 결재 목록에 제안(요약·고칠 수 있는 필드)", r.data.approvals.some(a => a.id === prop.id && a.canDecide && a.action.summary.includes("제안 회의") && a.action.editable.includes("title")), r.data);
  r = await A.call(`/api/approvals/${prop.id}`, { method: "POST", body: { decision: "approve", edits: { time: "25:00" } } });
  check("고친 값이 틀리면 400, 결재는 그대로", r.status === 400 && (await A.call(`/api/approvals/${prop.id}`)).data.approval.status === "pending", r.data);
  r = await A.call(`/api/approvals/${prop.id}`, { method: "POST", body: { decision: "approve", edits: { title: "팀 제안 회의", time: "16:00" } } });
  check("주인이 고쳐서 승인 → 저장", r.status === 200 && r.data.approval.status === "approved" && r.data.approval.action.result.edited === true && r.data.approval.action.result.eventId > 0, r.data);
  const evNow = (await A.call(`/api/events?from=${day1}&to=${day1}`)).data.events.find(e => e.title === "팀 제안 회의");
  check("일정에 고친 값으로 들어감", evNow && evNow.time === "16:00" && evNow.source === "agent", evNow);
  r = await A.call("/api/audit?changes=1");
  const wr = r.data.items.find(i => i.action === "events.create" && i.actorId === cueId);
  check("행동 기록: 누가·누가 승인·전/후", wr && wr.before === null && wr.after.title === "팀 제안 회의" && wr.after.time === "16:00" && wr.approvedBy === "주인(고쳐서 승인)", r.data.items.slice(0, 3));
  r = await cue("/api/approvals?mine=1");
  check("에이전트가 결과를 봄", r.data.approvals.find(a => a.id === prop.id)?.action.result.eventId === evNow.id, r.data);
  await new Promise(res => setTimeout(res, 800));
  r = await cue("/api/events", { method: "POST", body: { title: "반려될 일정", day: day1, time: "09:00" } });
  const prop2 = r.data.approval;
  r = await A.call(`/api/approvals/${prop2.id}`, { method: "POST", body: { decision: "reject" } });
  check("반려하면 저장 안 됨", r.data.approval.status === "rejected" && !(await A.call(`/api/events?from=${day1}&to=${day1}`)).data.events.some(e => e.title === "반려될 일정"));
  await A.call(`/api/agents/${cueId}/grants`, { method: "PUT", body: { area: "schedule", mode: "write", on: false } });
  check("개인정보는 기본 거부", (await cue("/api/agent/profile")).status === 403);

  // ---------- 일정 · 돈 · 알림 (짧게) ----------
  const today = (await A.call("/api/home")).data.today;
  check("일정 넣기 · 같은 일정 막기", (await A.call("/api/events", { method: "POST", body: { title: "재시작 확인 일정", day: today, time: "23:50" } })).status === 201 && (await A.call("/api/events", { method: "POST", body: { title: "재시작 확인 일정", day: today, time: "23:50" } })).data.duplicate === true);
  const pay = (await A.call("/api/inbox")).data.items.find(i => i.canDraftTxn);
  check("결제 알림 → 장부 초안", (await A.call(`/api/inbox/${pay.id}/draft`, { method: "POST", body: { type: "txn" } })).data.txn.status === "draft");

  // ---------- 내보내기 · 연결 해제 ----------
  r = await A.call("/api/export");
  const ex = JSON.stringify(r.data);
  check("내보내기: 모든 데이터, 에이전트 코드·웹훅 비밀값은 빼고", r.status === 200 && r.data.messages.length > 5 && r.data.agents.some(a => a.hasCode) && !ex.includes("token_hash") && !ex.includes("hook-secret-1") && !ex.includes(CUE.slice(-20)), Object.keys(r.data));
  check("계정 내보내기: 비밀번호 해시 없음", !JSON.stringify((await A.call("/api/auth/export")).data).includes("hash"));
  await A.call(`/api/agents/${pallyId}`, { method: "DELETE" });
  check("연결 해제 → 에이전트 코드 즉시 폐기", (await pally("/api/me")).status === 401);

  // ---------- 탈퇴 ----------
  // [클로드1] L-11: 탈퇴하면 그 사람이 한 신고도 지움(처리방침 3조)
  const pg = (await P.call("/api/agents", { method: "POST", body: { kind: "security", name: "지킴이" } })).data.agent;
  await P.call(`/api/agents/${pg.id}/tasks`, { method: "POST", body: { text: "보안 점검해줘" } });
  const pm = (await P.call("/api/messages?channel=security")).data.messages.filter(m => m.author === "agent").at(-1);
  await P.call("/api/reports", { method: "POST", body: { place: "channel", id: pm.id, reason: "other", note: "[테스트] 탈퇴 시험" } });
  const admList = async () => (await client(srv.url).call("/api/admin/reports?status=all", { csrf: false, headers: { authorization: "Bearer " + ADMIN.ATRIUM_ADMIN_TOKEN } })).data.reports;
  const pUser = (await admList()).find(x => x.note === "[테스트] 탈퇴 시험")?.user;
  check("탈퇴는 확인 글자가 있어야", (await P.call("/api/auth/delete", { method: "POST", body: {} })).status === 400);
  r = await P.call("/api/auth/delete", { method: "POST", body: { confirm: "탈퇴" } });
  lo = (await P.call("/api/auth/login/passkey/options", { method: "POST" })).data;
  check("탈퇴 → 그 사람이 한 신고도 운영자 목록에서 지워짐", !!pUser && !(await admList()).some(x => x.user === pUser), pUser);
  check("탈퇴 → 세션 끝 · 패스키로도 로그인 안 됨", r.status === 200 && (await P.call("/api/home")).status === 401 && (await P.call("/api/auth/login/passkey/finish", { method: "POST", body: { challengeId: lo.challengeId, credential: await auth.get(lo.publicKey, srv.url) } })).status === 401);
  check("다른 사용자(주인)는 그대로", (await A.call("/api/home")).status === 200);

  // ---------- 재시작해도 남는지 ----------
  const dir = srv.dir; await srv.stop();
  srv = await startServer({ dir, keep: true, vars: ADMIN }); // [클로드1] 점검 #57: 아래에서 한 번 더 껐다 켜서 키를 바꿔 봄
  const A2 = client(srv.url);
  r = await A2.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "correct-horse-9" } });
  const evs = (await A2.call(`/api/events?from=${today}&to=${today}`)).data.events;
  check("서버를 껐다 켜도 계정·일정·대화·에이전트 코드가 그대로", r.status === 200 && evs.some(e => e.title === "재시작 확인 일정") && (await A2.call("/api/messages?channel=security")).data.messages.length >= 3 && (await agentClient(srv.url, CUE)("/api/me")).status === 200, evs.map(e => e.title));

  // ---------- [클로드1] 점검 #57: 비밀값 잠근 키가 바뀌어 못 풀면 웹훅을 보내지 않고 secret-error 로 기록 ----------
  { const dir2 = srv.dir; await srv.stop();
    srv = await startServer({ dir: dir2, keep: false, vars: { ...ADMIN, ATRIUM_KEY_SECRET: "test-OTHER-key-secret-9876543210" } });
    const A3 = client(srv.url);
    await A3.call("/api/auth/login/password", { method: "POST", body: { login: "owner1", password: "correct-horse-9" } });
    const before = hooks.length;
    await A3.call(`/api/agents/${cueId}/tasks`, { method: "POST", body: { text: "[테스트] 키 바뀐 뒤 깨우기" } });
    let st = null;
    for (let i = 0; i < 40; i++) { await sleep(250); st = (await A3.call(`/api/agents/${cueId}`)).data?.agent?.hook?.lastStatus; if (st && st !== "204") break; }
    await sleep(500);
    check("키가 바뀌어 웹훅 비밀값을 못 풀면 안 보냄(서명 없이 나가지 않음)", hooks.length === before, hooks.slice(before).map(h => h.headers));
    check("그때 에이전트 깨우기 상태 = secret-error", st === "secret-error", st); }
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  hookSrv.close(); await srv.stop();
}
console.log(`\n${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
