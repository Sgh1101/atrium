// 대화 채널 · 주제 감지 · 비밀값 감지. 에이전트가 말할 때 서버가 이 규칙으로 막는다(봇이 규칙을 몰라도 지켜짐).

export const CHANNELS = {
  general: { name: "일반", desc: "가벼운 이야기 · 공지" },
  security: { name: "보안", desc: "보안 점검 · 의심 접근 · 비밀값 노출 · 사고" },
  schedule: { name: "일정", desc: "일정 공유 · 바뀐 약속" },
  money: { name: "돈", desc: "지출 · 수입 · 장부" },
  alerts: { name: "알림", desc: "메일·결제 알림 요약" },
};
export const CHANNEL_KEYS = Object.keys(CHANNELS);
export const validChannel = (c) => CHANNEL_KEYS.includes(c);
/** 새 에이전트가 처음 말할 수 있는 곳: 일반 + 보안 + 알림 (보안 신고는 막히면 안 되니까) */
export const DEFAULT_SPEAK = ["general", "security", "alerts"];

// 주제 → 그 주제를 말해도 되는 채널들. on 이 기본값. 보안 이야기는 보안·알림 채널에서만(끌 수 없음)
export const TOPICS = {
  security: { name: "보안", channels: ["security", "alerts"], on: true, locked: true, re: /보안|취약|해킹|해커|유출|침입|피싱|스미싱|악성|랜섬|바이러스|멀웨어|계정\s*탈취|비밀\s*번호|패스워드|암호\s*키|토큰\s*(노출|유출|탈취)|인증\s*번호|2\s*단계\s*인증|이중\s*인증|로그인\s*(시도|실패)|의심(스러운)?\s*(접속|접근|로그인|요청)|무단\s*(접속|접근)|권한\s*상승|\bcve-\d|\bxss\b|\bcsrf\b|sql\s*injection|exploit|vulnerab|phishing|malware|breach|security|password/i },
  schedule: { name: "일정", channels: ["schedule", "alerts"], on: false, re: /일정|약속|회의|미팅|예약|마감|\d{1,2}\s*월\s*\d{1,2}\s*일|\d{1,2}\/\d{1,2}|(오늘|내일|모레)\s*\d{1,2}\s*시/ },
  money: { name: "돈", channels: ["money", "alerts"], on: false, re: /\d[\d,.]*\s*(?:[억만천백]\s*\d*\s*)*원|지출|수입|잔액|가계부|결제|송금|이체|카드값|월급/ },
};
export const TOPIC_KEYS = Object.keys(TOPICS);
export const topicsOf = (text) => TOPIC_KEYS.filter(k => TOPICS[k].re.test(String(text || "")));

// ---------- 비밀값 · 민감정보 감지 ----------
function luhn(d) { let s = 0, alt = false; for (let i = d.length - 1; i >= 0; i--) { let n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }
function rrnValid(m) { // 주민등록번호 앞 6자리가 날짜 모양인지
  const mm = +m.slice(2, 4), dd = +m.slice(4, 6);
  return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
}
const SECRET_RULES = [
  ["API 키", /\bsk-[A-Za-z0-9_-]{16,}|\bsk_(live|test)_[A-Za-z0-9]{10,}|AKIA[0-9A-Z]{16}|\bAIza[0-9A-Za-z_-]{30,}|\bghp_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bsecret_[A-Za-z0-9]{30,}|\bntn_[A-Za-z0-9]{30,}/],
  ["에이전트 토큰", /\bagt_[A-Za-z0-9_-]{20,}/],
  ["개인 키", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JWT", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ["비밀번호", /(비밀\s*번호|패스워드|password|passwd|\bpw\b|암호)\s*(?:[:=]|는|은|가|이)\s*["']?(?=[^\s"']*[\d!@#$%^&*])[^\s"']{6,}/i],
];
/** 글 속 비밀값 종류들 (없으면 []) */
export function secretsIn(text) {
  const s = String(text || ""), found = [];
  for (const [name, re] of SECRET_RULES) if (re.test(s)) found.push(name);
  for (const m of s.matchAll(/(?<!\d)(\d{6})\s*-\s*([1-4]\d{6})(?!\d)/g)) if (rrnValid(m[1])) { found.push("주민등록번호"); break; }
  for (const m of s.matchAll(/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g)) { const d = m[0].replace(/\D/g, ""); if (d.length >= 13 && d.length <= 19 && luhn(d) && !/^(\d)\1+$/.test(d)) { found.push("카드 번호"); break; } }
  return [...new Set(found)];
}

// ---------- 같은 말인지 (중복 막기) ----------
export const normText = (t) => String(t ?? "").normalize("NFKC").toLowerCase().replace(/@[\p{L}\p{N}_.-]+/gu, "").replace(/[^\p{L}\p{N}]/gu, "");
export function similar(a, b) {
  const x = normText(a), y = normText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const A = new Map(); for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); A.set(g, (A.get(g) || 0) + 1); }
  let inter = 0; for (let i = 0; i < y.length - 1; i++) { const g = y.slice(i, i + 2), n = A.get(g); if (n) { inter++; A.set(g, n - 1); } }
  return (2 * inter) / (x.length + y.length - 2);
}
