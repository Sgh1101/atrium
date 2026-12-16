// 권한(스코프). 검사는 서버에서만 한다. 화면 스위치는 편의일 뿐이다.
// ready: true = 언제나 됨, "tools" = 데이터를 주는 서버(클로드2 App DO)와 합쳐졌을 때만 됨(2단계), false = 아직 안 됨.
// 켜진 권한으로 읽은 데이터는 그 에이전트의 API 제공사(OpenAI·xAI·Anthropic 등)로 보내진다.

export const SCOPES = [
  { key: "chat.reply", label: "답하기", desc: "주인 메시지에 답해요", ready: true },
  { key: "schedule.read", label: "일정 보기", desc: "확정된 일정을 읽어요", ready: "tools" },
  { key: "schedule.write", label: "일정 초안", desc: "일정 초안을 넣어요(확인해야 확정)", ready: "tools" },
  { key: "ledger.read", label: "가계부 보기", desc: "이번 달 요약과 잔액을 읽어요", ready: "tools" },
  { key: "ledger.write", label: "가계부 초안", desc: "가계부 초안을 적어요(확인해야 반영)", ready: "tools" },
  { key: "notify.send", label: "알림 보내기", desc: "알림함에 올리거나 기기로 알려요", ready: false },
  { key: "share.read", label: "내 정보 보기", desc: "이름·생일·주소·전화·메모를 읽어요", ready: "tools" },
  { key: "share.write", label: "공유 설정 바꾸기", desc: "공유 설정을 바꿔요", ready: false },
];
export const SCOPE_KEYS = SCOPES.map((s) => s.key);
const BY_KEY = new Map(SCOPES.map((s) => [s.key, s]));

// 주인 결정(12/3): 처음 연결하면 chat.reply 만 켠다.
export function defaultScopes() {
  const o = {};
  for (const k of SCOPE_KEYS) o[k] = k === "chat.reply";
  return o;
}

// 알 수 없는 키는 무시, 값은 boolean 만 받는다.
export function sanitizeScopePatch(patch) {
  const out = {};
  if (!patch || typeof patch !== "object") return out;
  for (const [k, v] of Object.entries(patch)) if (BY_KEY.has(k) && typeof v === "boolean") out[k] = v;
  return out;
}

// 결과: { ok: true } 또는 { ok: false, status, error }
export function checkScope(agent, scope, { tools = false } = {}) {
  if (!agent) return { ok: false, status: 404, error: "없는 에이전트예요" };
  if (!BY_KEY.has(scope)) return { ok: false, status: 400, error: "없는 권한이에요" };
  if (agent.status === "revoked") return { ok: false, status: 403, error: "연결이 끊긴 에이전트예요" };
  if (agent.status === "paused") return { ok: false, status: 403, error: "일시정지된 에이전트예요" };
  if (agent.status !== "connected") return { ok: false, status: 403, error: "아직 연결되지 않았어요" };
  if (!agent.enabled) return { ok: false, status: 403, error: "전원이 꺼져 있어요" };
  if (!agent.scopes || agent.scopes[scope] !== true) return { ok: false, status: 403, error: `권한이 꺼져 있어요: ${scope}` };
  const ready = BY_KEY.get(scope).ready;
  if (ready === false || (ready === "tools" && !tools)) return { ok: false, status: 501, error: "아직 1단계가 아닙니다" };
  return { ok: true };
}

export function allowedScopes(agent, opts = {}) {
  return SCOPE_KEYS.filter((k) => checkScope(agent, k, opts).ok);
}

// 화면용: 이 서버에서 실제로 되는 권한인지 표시
export function scopesFor({ tools = false } = {}) {
  return SCOPES.map((s) => ({ ...s, ready: s.ready === true || (s.ready === "tools" && tools) }));
}
