// 비밀값 감지·가리기. LLM 응답을 저장·표시하기 전에 쓴다.
// 감지는 클로드2 channels.js 의 secretsIn 이 기준(같은 기능은 클로드2 우선). 여기 패턴은 "어디를 가릴지"를 찾는 용도.
// 가린 뒤에도 secretsIn 이 무언가 찾으면 글 전체를 가린다(놓치는 것보다 낫다).
import { secretsIn } from "../channels.js";

const PATTERNS = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g, // OpenAI / Anthropic
  /\bxai-[A-Za-z0-9_-]{16,}/g, // xAI(그록)
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google
  /\bxox[abpors]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bntn_[A-Za-z0-9]{20,}|\bsecret_[A-Za-z0-9]{30,}/g, // Notion
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe (클로드2 규칙)
  /\bagt_[A-Za-z0-9_-]{20,}/g, // 아트리움 에이전트 코드 (클로드2 규칙)
  /(?<!\d)\d{6}\s*-\s*[1-4]\d{6}(?!\d)/g, // 주민등록번호 모양
  /(?<![A-Za-z])(?:password|passwd|pwd|비밀번호|입장\s*코드|api[_ -]?key|token|secret)\s*[:=]\s*\S{6,}/gi,
];

export const MASK = "[가림]";

// extra: 이 서버가 아는 실제 비밀값(입장 코드 등). 정확히 같은 문자열이 나오면 가린다.
export function redactSecrets(text, extra = []) {
  let s = String(text ?? "");
  for (const v of extra) if (v && String(v).length >= 6) s = s.split(String(v)).join(MASK);
  for (const re of PATTERNS) s = s.replace(re, MASK);
  if (secretsIn(s).length) return `${MASK} (${secretsIn(s).join(", ")}이(가) 들어 있어 가렸어요)`;
  return s;
}

export function hasSecret(text, extra = []) {
  return secretsIn(text).length > 0 || redactSecrets(text, extra) !== String(text ?? "");
}
