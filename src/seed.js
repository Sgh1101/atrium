// 처음 실행 · "테스트 데이터 초기화" 때 넣는 가짜 데이터. 실제 개인 데이터는 가져오지 않는다.

export const SEED_PROFILE = { name: "테스트 사용자", birthday: "2000-01-01", address: "서울시 예시구 테스트로 1 (가짜 주소)", phone: "010-0000-0000 (가짜 번호)", memo: "이 정보는 모두 테스트용이에요" };

export const SEED_ACCOUNTS = [
  { name: "현금 (테스트)", type: "cash", opening: 50000 },
  { name: "모두은행 (테스트)", type: "bank", opening: 1200000 },
  { name: "하나로카드 (테스트)", type: "card", opening: 0 },
];

/** today 기준으로 이번 달·지난달에 흩어진 장부. account 는 SEED_ACCOUNTS 순서(0~2) */
export function seedTxns(today, addDays) {
  const d = (n) => addDays(today, n);
  return [
    { day: d(-1), kind: "out", amount: 9000, account: 0, category: "식비", memo: "점심 김밥" },
    { day: d(-1), kind: "out", amount: 1450, account: 2, category: "교통", memo: "지하철" },
    { day: d(-2), kind: "out", amount: 4500, account: 2, category: "식비", memo: "커피" },
    { day: d(-3), kind: "in", amount: 2500000, account: 1, category: "월급", memo: "월급 (테스트)" },
    { day: d(-3), kind: "transfer", amount: 300000, account: 1, to: 0, category: "이체", memo: "현금 찾기" },
    { day: d(-4), kind: "out", amount: 59000, account: 2, category: "쇼핑", memo: "운동화" },
    { day: d(-6), kind: "out", amount: 13500, account: 2, category: "구독", memo: "음악 구독" },
    { day: d(-8), kind: "out", amount: 27000, account: 1, category: "생활", memo: "관리비" },
    { day: d(-10), kind: "out", amount: 15000, account: 0, category: "문화·여가", memo: "영화" },
    { day: d(-12), kind: "out", amount: 8800, account: 2, category: "의료", memo: "약국" },
    { day: d(-35), kind: "out", amount: 42000, account: 2, category: "식비", memo: "외식" },
    { day: d(-36), kind: "in", amount: 2500000, account: 1, category: "월급", memo: "월급 (테스트)" },
  ];
}

export function seedEvents(today, addDays) {
  const d = (n) => addDays(today, n);
  return [
    { title: "팀 회의", day: d(0), time: "15:00", endTime: "16:00", location: "3층 회의실", remindMin: 10 },
    { title: "헬스", day: d(1), time: "07:00", remindMin: 30 },
    { title: "친구 생일 저녁", day: d(2), time: "19:00", location: "강남역", remindMin: 60 },
    { title: "보고서 마감", day: d(4), time: null },
    { title: "치과 검진", day: d(6), time: "10:00", location: "예시치과", remindMin: 60 },
    { title: "영어 학원", day: d(8), time: "18:30" },
  ];
}

/** 처음 연결돼 있는 테스트 에이전트 (권한은 모두 꺼짐) */
export const SEED_AGENTS = [
  { name: "일정 비서", kind: "schedule" },
  { name: "가계부 비서", kind: "money" },
];
