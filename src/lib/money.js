// 돈: 금액 읽기 · 종류 · 분류 짐작 (chattttt 가계부 로직) + 결제 알림 → 장부 초안 읽기

/** "9,000" · "9천" · "1만2천원" · 9000 → 9000 (못 읽으면 NaN) */
export function parseWon(v) {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v) : NaN;
  const s = String(v ?? "").replace(/[,\s원₩]/g, "");
  if (!s || !/^(\d+(\.\d+)?(억|만|천|백)?)+$/.test(s)) return NaN;
  const unit = { 억: 1e8, 만: 1e4, 천: 1e3, 백: 100 }; let t = 0;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(억|만|천|백)?/g)) t += parseFloat(m[1]) * (m[2] ? unit[m[2]] : 1);
  return Math.round(t);
}

export const KIND_NAME = { in: "수입", out: "지출", transfer: "이체" };
export const CATS = { out: ["식비", "교통", "쇼핑", "구독", "문화·여가", "생활", "의료", "교육", "기타"], in: ["월급", "용돈", "환급", "기타"], transfer: ["이체"] };
export const txnKind = (v) => /^(in|income|수입|들어옴|입금)$/i.test(String(v)) ? "in" : /^(out|expense|지출|나감|출금)$/i.test(String(v)) ? "out" : /^(transfer|move|이체|충전)$/i.test(String(v)) ? "transfer" : null;

const CAT_WORDS = [
  ["in", "월급", /월급|급여|salary/i],
  ["in", "용돈", /용돈/],
  ["in", "환급", /환급|환불|refund/i],
  ["out", "식비", /밥|점심|저녁|아침|식사|배달|치킨|피자|버거|국밥|김밥|라면|분식|식당|떡볶이|초밥|고기|커피|카페|스타벅스|투썸|이디야|메가커피|편의점|cu|gs25|세븐일레븐|배민|요기요|쿠팡이츠|베이커리|빵/i],
  ["out", "교통", /버스|지하철|택시|교통|기차|ktx|srt|주유|기름|톨게이트|따릉이|킥보드|주차|카카오t|티머니/i],
  ["out", "구독", /구독|넷플릭스|유튜브|스포티파이|멜론|티빙|웨이브|요금제|통신|디즈니|정기결제/i],
  ["out", "문화·여가", /영화|게임|pc방|노래|볼링|공연|콘서트|여행|cgv|메가박스|롯데시네마|스팀/i],
  ["out", "의료", /병원|약국|치과|의원|한의원|진료/],
  ["out", "교육", /학원|교재|문제집|강의|인강|책|서점|교보/],
  ["out", "생활", /다이소|마트|이마트|홈플러스|생활|세탁|관리비|전기|가스|수도/],
  ["out", "쇼핑", /옷|신발|쿠팡|무신사|올리브영|쇼핑|가방|화장품|11번가|g마켓/i],
];
export function guessCat(kind, memo) {
  if (kind === "transfer") return "이체";
  for (const [k, c, re] of CAT_WORDS) if (k === kind && re.test(String(memo || ""))) return c;
  return "기타";
}

/**
 * 결제·입금 알림 글 → 장부 초안 {kind, amount, memo, category, cardHint}
 * 예) "[테스트카드] 승인 12,800원 일시불 12/03 08:12 스타벅스 역삼점" → 지출 12800 스타벅스 역삼점 식비
 * 못 읽으면 null. 실제 카드사 형식이 아니라 테스트 알림 형식을 기준으로 한 단순 규칙이다.
 */
export function draftFromPayment(text) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  const m = /(\d[\d,]*(?:\.\d+)?)\s*원/.exec(s) || /₩\s*(\d[\d,]*)/.exec(s);
  if (!m) return null;
  const amount = parseWon(m[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const kind = /입금|받기|받았|환불|환급|급여|월급|용돈/.test(s) ? "in" : /이체|충전/.test(s) && !/승인|결제/.test(s) ? "transfer" : "out";
  // 가게 이름: 금액 뒤의 시각·일시불·날짜를 걷어 낸 나머지 끝부분
  let tail = s.slice(m.index + m[0].length)
    .replace(/일시불|할부\s*\d*개?월?|체크|신용|승인|결제|누적[^ ]*|잔액[^ ]*/g, " ")
    .replace(/\d{1,2}\/\d{1,2}|\d{1,2}:\d{2}|\d{4}[-./]\d{1,2}[-./]\d{1,2}/g, " ")
    .replace(/[\[\]()]/g, " ").replace(/\s+/g, " ").trim();
  if (!tail) tail = s.slice(0, m.index).replace(/\[[^\]]*\]|정기결제|승인|결제|입금|알림|테스트/g, " ").replace(/\s+/g, " ").trim();
  const memo = tail.slice(0, 40) || (kind === "in" ? "입금" : "결제");
  const card = /\[([^\]]+)\]/.exec(s);
  return { kind, amount, memo, category: guessCat(kind, memo + " " + s), cardHint: card ? card[1] : null };
}

/** 말로 한 지출·수입: "점심 9천원 썼어" → {kind:"out", amount:9000, memo:"점심"} (금액이 없으면 null) */
export function parseSpend(text) {
  const s = String(text || "").replace(/(\d)\s+(?=[억만천백원\d])/g, "$1").replace(/([억만천백])\s+(?=\d)/g, "$1");
  const m = /(\d[\d,.]*(?:[억만천백]\d*)*)\s*원/.exec(s) || /(\d[\d,.]*(?:[억만천백]\d*)*[억만천백])/.exec(s);
  if (!m) return null;
  const amount = parseWon(m[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const kind = /받았|들어왔|수입|월급|용돈|입금/.test(s) ? "in" : "out";
  const memo = (s.slice(0, m.index) + " " + s.slice(m.index + m[0].length))
    .replace(/(썼어요?|샀어요?|결제했어요?|냈어요?|받았어요?|들어왔어요?|썼|샀|냈|받았|들어왔)/g, " ")
    .replace(/(적어|기록해|넣어)\s*(줘|주세요|줄래)?|으로|로|에서|에|을|를|[.!~?]/g, " ")
    .replace(/\s+/g, " ").trim().slice(0, 40);
  return { kind, amount, memo: memo || KIND_NAME[kind] };
}

export const won = (n) => `${Math.round(n).toLocaleString("ko-KR")}원`;
