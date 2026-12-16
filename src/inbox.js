// 알림함: 메일·결제·문자를 "가져온 것처럼" 보이는 테스트 알림. 실제 메일·문자·은행에는 접속하지 않는다.
// 모든 테스트 알림의 보낸 곳에는 [테스트] 표시가 붙는다.

export const CHANNELS = { email: "메일", payment: "결제", sms: "문자", app: "앱" };
export const INBOX_CATS = { payment: "결제", schedule: "일정", email: "메일", delivery: "택배", etc: "기타" };

/** 분류 규칙 (위에서부터 먼저 맞는 것) */
export function classify(item) {
  const s = `${item.sender || ""} ${item.subject || ""} ${item.body || ""}`;
  if (item.channel === "payment" || /승인|결제|입금|출금|이체|원\s*(사용|결제)|청구/.test(s) && /\d[\d,]*\s*원/.test(s)) return "payment";
  if (/택배|배송|도착|운송장|배달\s*완료/.test(s)) return "delivery";
  if (/일정|예약|회의|미팅|약속|변경|안내.*(\d{1,2}\s*월|\d{1,2}\/\d{1,2}|요일)|(\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\/\d{1,2}).*(\d{1,2}\s*시|\d{1,2}:\d{2})/.test(s)) return "schedule";
  if (item.channel === "email") return "email";
  return "etc";
}

// 테스트 알림 묶음. {d} = 오늘 기준 며칠 뒤 "M월 D일", {wd} = 다음 주 요일 이름
const POOL = [
  { channel: "payment", sender: "[테스트] 하나로카드", subject: "승인 12,800원", body: "[테스트카드] 승인 12,800원 일시불 08:12 스타벅스 역삼점" },
  { channel: "payment", sender: "[테스트] 하나로카드", subject: "정기결제 13,500원", body: "[테스트카드] 넷플릭스 정기결제 13,500원 승인" },
  { channel: "payment", sender: "[테스트] 모두은행", subject: "입금 50,000원", body: "[테스트은행] 입금 50,000원 엄마 용돈" },
  { channel: "payment", sender: "[테스트] 하나로카드", subject: "승인 4,700원", body: "[테스트카드] 승인 4,700원 일시불 19:40 GS25 테헤란점" },
  { channel: "payment", sender: "[테스트] 하나로카드", subject: "승인 32,000원", body: "[테스트카드] 승인 32,000원 일시불 13:05 다이소 강남점" },
  { channel: "email", sender: "[테스트] 팀장 김예시", subject: "팀 회의 안내", body: "{d2} 오후 3시 팀 회의가 있어요. 장소는 3층 회의실입니다." },
  { channel: "email", sender: "[테스트] 예시치과", subject: "예약 확인", body: "{d5} 오전 10시 치과 진료 예약이 확인되었습니다." },
  { channel: "email", sender: "[테스트] 뉴스레터", subject: "이번 주 소식", body: "이번 주에 읽을 만한 글을 모았어요. (테스트 메일)" },
  { channel: "sms", sender: "[테스트] 예시택배", subject: "배송 완료", body: "고객님의 택배가 문 앞에 배송 완료되었습니다. (테스트)" },
  { channel: "app", sender: "[테스트] 예시학원", subject: "수업 시간 변경", body: "다음 주 {wd}요일 수학 수업이 오후 4시로 바뀌었어요." },
  { channel: "sms", sender: "[테스트] 예시은행", subject: "보안 안내", body: "본인이 요청하지 않은 인증번호는 누구에게도 알려 주지 마세요. (테스트)" },
];

const fill = (s, today, addDays) => String(s)
  .replace(/\{d(\d+)\}/g, (_, n) => { const [, m, d] = addDays(today, +n).split("-").map(Number); return `${m}월 ${d}일`; })
  .replace(/\{wd\}/g, "수");

/** 처음 넣는 테스트 알림 (조금씩 지난 시각) */
export function seedInbox(now, today, addDays) {
  return POOL.slice(0, 9).map((p, i) => ({ ...p, subject: fill(p.subject, today, addDays), body: fill(p.body, today, addDays), ts: now - (i * 47 + 5) * 60000 }));
}
/** "테스트 알림 받기": 묶음에서 하나 (번갈아) */
export function nextTestItem(n, now, today, addDays) {
  const p = POOL[n % POOL.length];
  return { ...p, subject: fill(p.subject, today, addDays), body: fill(p.body, today, addDays), ts: now };
}
