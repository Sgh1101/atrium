// 2단계: API 키 에이전트가 쓸 수 있는 도구. 도구마다 권한(스코프) 하나.
// - 실행 전에 서버가 checkScope 로 다시 본다(모델이 무엇을 부르든).
// - 쓰는 도구는 전부 "초안"만 만든다. 주인이 확인해야 반영된다(프롬프트 주입 대비).
// - 실제 데이터는 host(클로드2 App DO)가 준다. host 가 없으면 도구도 없다.

const DAY = { type: "string", description: "날짜 YYYY-MM-DD" };

export const TOOLS = [
  {
    name: "list_events", scope: "schedule.read", host: "listEvents",
    description: "확정된 일정을 기간으로 본다. 최대 62일.",
    parameters: { type: "object", properties: { from: DAY, to: DAY }, required: ["from", "to"], additionalProperties: false },
  },
  {
    name: "add_event_draft", scope: "schedule.write", host: "addEventDraft",
    description: "일정 초안을 넣는다. 주인이 확인해야 확정된다.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "일정 이름(100자 이하)" }, day: DAY,
        time: { type: "string", description: "시작 시각 HH:MM (없으면 종일)" },
        location: { type: "string" }, note: { type: "string" },
      },
      required: ["title", "day"], additionalProperties: false,
    },
  },
  {
    name: "money_summary", scope: "ledger.read", host: "moneySummary",
    description: "이번 달 수입·지출 합계와 분류별 금액, 계좌 잔액을 본다.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "add_txn_draft", scope: "ledger.write", host: "addTxnDraft",
    description: "가계부 초안을 적는다. 주인이 확인해야 장부에 반영된다.",
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["out", "in"], description: "out=지출, in=수입" },
        amount: { type: "integer", description: "원 단위 금액(양수)" },
        memo: { type: "string", description: "내용(예: 점심)" }, day: DAY,
        category: { type: "string" },
      },
      required: ["kind", "amount", "memo"], additionalProperties: false,
    },
  },
  {
    name: "read_profile", scope: "share.read", host: "readProfile",
    description: "주인이 적어 둔 내 정보(이름·생일·주소·전화·메모)를 본다.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
];
export const TOOL_SCOPES = new Set(TOOLS.map((t) => t.scope));
const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));
export const toolByName = (n) => BY_NAME.get(String(n)) || null;

// host 가 그 도구를 실제로 갖고 있을 때만 쓸 수 있다.
export function toolsFor(allowed, host) {
  if (!host) return [];
  return TOOLS.filter((t) => allowed.includes(t.scope) && typeof host[t.host] === "function");
}

const MAX_RESULT = 4000;
// 모델에게 돌려줄 결과 문자열. 길면 자른다.
export function resultText(obj) {
  let s;
  try { s = JSON.stringify(obj); } catch { s = '{"error":"결과를 만들지 못했어요"}'; }
  return s.length > MAX_RESULT ? s.slice(0, MAX_RESULT) + "…(잘림)" : s;
}

// 모델이 준 인자를 스키마의 키만 남기고 문자열 길이를 제한한다.
export function cleanArgs(tool, raw) {
  let a = raw;
  if (typeof a === "string") { try { a = JSON.parse(a || "{}"); } catch { return null; } }
  if (!a || typeof a !== "object" || Array.isArray(a)) a = {};
  const out = {};
  for (const [k, spec] of Object.entries(tool.parameters.properties)) {
    if (a[k] == null) continue;
    if (spec.type === "integer") { const n = Number(a[k]); if (!Number.isFinite(n)) return null; out[k] = Math.trunc(n); }
    else out[k] = String(a[k]).slice(0, 300);
    if (spec.enum && !spec.enum.includes(out[k])) return null;
  }
  for (const k of tool.parameters.required || []) if (out[k] == null || out[k] === "") return null;
  return out;
}
