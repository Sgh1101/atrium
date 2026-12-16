// 순수 함수 시험 (서버 없이): node --test test/unit.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractEvents, sameEvent, kstDay, addDays, guessEventCat } from "../src/lib/time.js";
import { parseWon, parseSpend, draftFromPayment, guessCat } from "../src/lib/money.js";
import { classify } from "../src/inbox.js";
import { respond } from "../src/agents.js";
import { PermissionDenied } from "../src/perm.js";
import { hashSecret, verifySecret, safeEqual } from "../src/lib/crypto.js";

const now = Date.UTC(2026, 11, 3, 3, 0); // 2026-12-03 12:00 KST (목)
const today = kstDay(now);

test("날짜·시간 읽기 (chattttt 에서 가져온 로직)", () => {
  assert.equal(today, "2026-12-03");
  assert.deepEqual(extractEvents("내일 오후 3시 치과", now), [{ title: "치과", day: "2026-12-04", time: "15:00", endTime: null }]);
  assert.deepEqual(extractEvents("12월 5일 2시~4시 팀 회의", now)[0], { title: "팀 회의", day: "2026-12-05", time: "14:00", endTime: "16:00" });
  assert.equal(extractEvents("다음 주 수요일 4시 수학 수업", now)[0].day, "2026-12-09");
  assert.equal(extractEvents("내일 몇 시야?", now).length, 0, "질문은 일정이 아님");
});
test("같은 일정 판정", () => {
  assert.ok(sameEvent({ day: "2026-12-05", time: "15:00", title: "팀 회의" }, { day: "2026-12-05", time: "15:00", title: "회의 (팀)" }) || sameEvent({ day: "2026-12-05", time: "15:00", title: "팀 회의" }, { day: "2026-12-05", time: "15:00", title: "팀회의" }));
  assert.ok(!sameEvent({ day: "2026-12-05", time: "15:00", title: "회의" }, { day: "2026-12-05", time: "15:00", title: "병원" }));
  assert.ok(!sameEvent({ day: "2026-12-05", time: "15:00", title: "회의" }, { day: "2026-12-06", time: "15:00", title: "회의" }));
  assert.equal(guessEventCat("치과 검진"), "health");
});
test("금액 읽기 · 말로 한 지출", () => {
  assert.equal(parseWon("9천"), 9000); assert.equal(parseWon("1만2천원"), 12000); assert.equal(parseWon("12,800"), 12800); assert.ok(Number.isNaN(parseWon("abc")));
  assert.deepEqual(parseSpend("점심 9천원 썼어"), { kind: "out", amount: 9000, memo: "점심" });
  assert.deepEqual(parseSpend("용돈 5만원 받았어"), { kind: "in", amount: 50000, memo: "용돈" });
  assert.equal(parseSpend("편의점에서 1만 2천원 썼어").amount, 12000);
  assert.equal(parseSpend("돈 없어"), null);
  assert.equal(guessCat("out", "스타벅스"), "식비");
});
test("결제 알림 → 장부 초안", () => {
  const d = draftFromPayment("[테스트카드] 승인 12,800원 일시불 08:12 스타벅스 역삼점");
  assert.deepEqual([d.kind, d.amount, d.memo, d.category], ["out", 12800, "스타벅스 역삼점", "식비"]);
  assert.equal(draftFromPayment("[테스트은행] 입금 50,000원 엄마 용돈").kind, "in");
  assert.equal(draftFromPayment("택배가 도착했어요"), null);
});
test("알림 분류", () => {
  assert.equal(classify({ channel: "payment", subject: "승인 4,700원", body: "" }), "payment");
  assert.equal(classify({ channel: "sms", subject: "배송 완료", body: "택배가 배송 완료" }), "delivery");
  assert.equal(classify({ channel: "email", subject: "팀 회의 안내", body: "12월 5일 오후 3시 팀 회의" }), "schedule");
  assert.equal(classify({ channel: "email", subject: "이번 주 소식", body: "뉴스레터" }), "email");
});

// 가짜 에이전트: tools 가 권한을 거부하면 데이터 없이 "권한 없음"으로 답한다
const ctx = { today, now, addDays };
const deny = (area, mode) => async () => { throw new PermissionDenied(area, mode); };
test("가짜 에이전트: 권한이 없으면 데이터를 안 받고 거부", async () => {
  let touched = false;
  const tools = { listEvents: async () => { touched = true; throw new PermissionDenied("schedule", "read"); } };
  const r = await respond({ id: 1, name: "일정 비서", kind: "schedule" }, "이번 주 일정 알려줘", tools, ctx);
  assert.equal(r.status, "denied"); assert.deepEqual(r.needs, { area: "schedule", mode: "read" }); assert.match(r.answer, /일정 보기 권한/);
  assert.ok(touched);
});
test("가짜 에이전트: 허용되면 답하고, 맡은 영역 밖이면 안 함", async () => {
  const tools = { listEvents: async () => [{ title: "팀 회의", day: "2026-12-03", time: "15:00", endTime: null, location: "" }] };
  const r = await respond({ id: 1, name: "일정 비서", kind: "schedule" }, "이번 주 일정 알려줘", tools, ctx);
  assert.equal(r.status, "done"); assert.match(r.answer, /팀 회의/);
  const r2 = await respond({ id: 1, name: "일정 비서", kind: "schedule" }, "이번 달 지출 알려줘", { moneySummary: deny("money", "read") }, ctx);
  assert.equal(r2.status, "unsupported");
  const added = [];
  const r3 = await respond({ id: 2, name: "만능", kind: "general" }, "내일 오후 3시 치과 넣어줘", { addEvent: async (e) => { added.push(e); return { event: { ...e, endTime: null } }; } }, ctx);
  assert.equal(r3.status, "done"); assert.equal(added[0].day, "2026-12-04"); assert.equal(added[0].time, "15:00"); assert.equal(added[0].title, "치과");
  const r4 = await respond({ id: 3, name: "가계부", kind: "money" }, "점심 9천원 썼어", { addTxnDraft: async (t) => ({ ...t, category: "식비" }) }, ctx);
  assert.match(r4.answer, /초안/);
});
test("주인 코드 저장: 원문 대신 PBKDF2 해시", async () => {
  const h = await hashSecret("correct horse");
  assert.ok(h.salt && h.hash && !JSON.stringify(h).includes("correct horse"));
  assert.ok(await verifySecret("correct horse", h)); assert.ok(!(await verifySecret("wrong", h)));
  assert.ok(safeEqual("a", "a") && !safeEqual("a", "ab"));
});

// ---------- 말하기 규칙 감지기 ----------
import { topicsOf, secretsIn, similar, TOPICS } from "../src/channels.js";
test("보안 주제 감지 (보안 이야기는 보안·알림에서만)", () => {
  for (const t of ["로그인 시도가 5번 실패했어요", "비밀번호 바꿔야 해요", "피싱 문자가 왔어요", "토큰 유출 의심", "XSS 취약점"]) assert.ok(topicsOf(t).includes("security"), t);
  for (const t of ["오늘 점심 뭐 먹지", "일정 보기 권한이 없어요", "회의 끝났어요"]) assert.ok(!topicsOf(t).includes("security"), t);
  assert.deepEqual(TOPICS.security.channels, ["security", "alerts"]);
  assert.ok(TOPICS.security.locked && TOPICS.security.on);
  assert.ok(topicsOf("점심 9천원 썼어").includes("money"));
});
test("비밀값 감지 (막아야 하는 것만)", () => {
  assert.deepEqual(secretsIn("키는 sk-abcdefghijklmnopqrstuv"), ["API 키"]);
  assert.deepEqual(secretsIn("카드 4111 1111 1111 1111"), ["카드 번호"]);
  assert.deepEqual(secretsIn("900101-1234567"), ["주민등록번호"]);
  assert.deepEqual(secretsIn("비밀번호: hunter2!x"), ["비밀번호"]);
  assert.ok(secretsIn("agt_u1234567_abcdefghijklmnopqrstuvwxyz").includes("에이전트 토큰"));
  for (const t of ["비밀번호 바꿨어", "010-1234-5678 로 전화해", "주문번호 1234 1234 1234 1234", "금액 12,800원"]) assert.deepEqual(secretsIn(t), [], t);
});
test("같은 말 판정 (말투가 달라도)", () => {
  assert.ok(similar("로그인 시도가 5번 실패했어요", "로그인 시도 5번 실패했습니다") >= 0.6);
  assert.ok(similar("@Cue 서버 점검 끝", "서버 점검 끝!") === 1);
  assert.ok(similar("점심 뭐 먹지", "보고서 마감") < 0.3);
});

// ---------- 패스키 해석 ----------
import { cborDecode, derToRaw, parseAuthData } from "../src/lib/webauthn.js";
import { cbor, rawToDer } from "./softauth.mjs";
test("CBOR · DER 서명 변환 · 인증기 데이터", () => {
  const v = cborDecode(cbor(new Map([["fmt", "none"], [1, 2], [-1, new Uint8Array([7, 8])], [3, -7]]))).value;
  assert.equal(v.get("fmt"), "none"); assert.equal(v.get(1), 2); assert.equal(v.get(3), -7); assert.deepEqual([...v.get(-1)], [7, 8]);
  const raw = new Uint8Array(64).map((_, i) => (i * 37 + 200) & 255);
  assert.deepEqual([...derToRaw(rawToDer(raw))], [...raw]);
  const ad = parseAuthData(new Uint8Array([...new Array(32).fill(1), 0x05, 0, 0, 0, 9]));
  assert.ok(ad.up && ad.uv && !ad.at); assert.equal(ad.signCount, 9);
});

// [클로드1 12/6] R-2 웹훅·AI 주소 SSRF: 이름이 사설 IP 로 풀리면 막음 (DoH 답은 가짜로 넣어 시험, 바깥으로 안 나감)
import { privateAnswer, resolvedPublic, guardedFetch, dnsCacheSize } from "../src/phase1/webhook-guard.js";
const dohStub = (answers) => async (u) => { const type = new URL(u).searchParams.get("type"); return new Response(JSON.stringify({ Status: 0, Answer: answers[type] || [] }), { status: 200 }); };
test("DoH 답에서 사설·예약·IPv4 매핑 주소를 잡는다", () => {
  assert.equal(privateAnswer({ Answer: [{ type: 1, data: "10.0.0.5" }] }), true);
  assert.equal(privateAnswer({ Answer: [{ type: 1, data: "169.254.169.254" }] }), true);
  assert.equal(privateAnswer({ Answer: [{ type: 28, data: "::ffff:10.0.0.1" }] }), true);
  assert.equal(privateAnswer({ Answer: [{ type: 28, data: "fd00::1" }] }), true);
  assert.equal(privateAnswer({ Answer: [{ type: 5, data: "x.example.com." }, { type: 1, data: "93.184.216.34" }] }), false);
});
test("이름이 사설 IP 로 풀리면 막고, 공개 IP 면 통과, 못 풀면 막는다", async () => {
  assert.equal((await resolvedPublic("evil-a.test", { fetchImpl: dohStub({ A: [{ type: 1, data: "192.168.0.10" }] }) })).ok, false);
  assert.equal((await resolvedPublic("evil-b.test", { fetchImpl: dohStub({ A: [{ type: 1, data: "93.184.216.34" }], AAAA: [{ type: 28, data: "fe80::1" }] }) })).ok, false);
  assert.equal((await resolvedPublic("good.test", { fetchImpl: dohStub({ A: [{ type: 1, data: "93.184.216.34" }] }) })).ok, true);
  assert.equal((await resolvedPublic("none.test", { fetchImpl: dohStub({}) })).ok, false);
  assert.equal((await resolvedPublic("down.test", { fetchImpl: async () => new Response("", { status: 502 }) })).ok, false);
  assert.equal((await resolvedPublic("93.184.216.34", { fetchImpl: async () => { throw new Error("부르면 안 됨"); } })).ok, true);
});
test("[클로드1] 점검 #52: 공개로 풀렸던 이름이 사설 IP 로 바뀌면 다음 확인에서 바로 막는다(공개 결과 캐시 없음)", async () => {
  let calls = 0, answer = "93.184.216.34";
  const flip = async (u) => { calls++; const type = new URL(u).searchParams.get("type"); return new Response(JSON.stringify({ Status: 0, Answer: type === "A" ? [{ type: 1, data: answer }] : [] }), { status: 200 }); };
  assert.equal((await resolvedPublic("rebind.test", { fetchImpl: flip })).ok, true);
  const before = calls; answer = "10.0.0.7";
  assert.equal((await resolvedPublic("rebind.test", { fetchImpl: flip })).ok, false);
  assert.ok(calls > before, "두 번째에도 DNS 를 다시 물어야 함");
});
test("[클로드1] 점검 #52: DNS 캐시는 커지지 않는다(막힌 결과만, 최대 256개)", async () => {
  const bad = dohStub({ A: [{ type: 1, data: "10.9.9.9" }] });
  for (let i = 0; i < 600; i++) await resolvedPublic(`many-${i}.test`, { fetchImpl: bad });
  assert.ok(dnsCacheSize() <= 256, `캐시 ${dnsCacheSize()}개`);
  await resolvedPublic("ok-many.test", { fetchImpl: dohStub({ A: [{ type: 1, data: "93.184.216.34" }] }) });
  assert.ok(dnsCacheSize() <= 256);
});
test("guardedFetch 는 이름이 사설 IP 로 풀리면 보내지 않는다(API 키·대화가 안 나감)", async () => {
  let sent = 0; const send = async () => { sent++; return new Response("ok"); };
  const bad = await guardedFetch("https://evil-c.test/v1/chat", { method: "POST" }, { fetchImpl: send, dns: true, dnsFetch: dohStub({ A: [{ type: 1, data: "10.1.2.3" }] }) });
  assert.equal(bad.ok, false); assert.equal(bad.status, "blocked"); assert.equal(sent, 0);
  const good = await guardedFetch("https://good-c.test/v1/chat", { method: "POST" }, { fetchImpl: send, dns: true, dnsFetch: dohStub({ A: [{ type: 1, data: "93.184.216.34" }] }) });
  assert.equal(good.ok, true); assert.equal(sent, 1);
});

// [데스크 클로드] 12/7: 체험 비서 모델 폐기(5028) 회귀 — 가입 때 저장된 옛 모델이 아니라 지금 모델로 부르는지
import * as hosted from "../src/hosted.js";
test("체험 비서: 저장된 옛 모델 대신 지금 모델로 부름", async () => {
  let used = null;
  const app = { env: { AI: { run: async (m) => { used = m; return { response: "연결됐어요" }; } } } };
  const r = await hosted.testTrial(app, { model: "@cf/meta/llama-3.1-8b-instruct", protocol: "workers-ai" });
  assert.equal(r.ok, true);
  assert.equal(used, hosted.TRIAL.model);
  assert.notEqual(hosted.TRIAL.model, "@cf/meta/llama-3.1-8b-instruct", "2026-05-30 폐기된 모델");
  const app2 = { env: { TRIAL_AI_MODEL: "@cf/x/other", AI: { run: async (m) => { used = m; return { response: "네" }; } } } };
  await hosted.testTrial(app2, { model: "old", protocol: "workers-ai" });
  assert.equal(used, "@cf/x/other", "var TRIAL_AI_MODEL 이 우선");
});
test("체험 비서: 모델 폐기 오류는 무료량 소진으로 착각하지 않음", async () => {
  const app = { env: { AI: { run: async () => { throw new Error("5028: @cf/meta/infire-llama-3.1-8b-instruct was deprecated on 2026-05-30."); } } } };
  const r = await hosted.testTrial(app, { model: "x", protocol: "workers-ai" });
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.error, /무료량/);
});
