// 테스트용 가짜 에이전트. 실제 모델 대신 규칙으로 답한다(오프라인, 결과가 매번 같음).
// 데이터는 tools(권한 검사를 거친 함수)로만 받는다. 권한이 없으면 tools 가 PermissionDenied 를 던지고 데이터는 오지 않는다.
// 나중에 진짜 모델로 바꿀 때도 respond(task, tools) 모양은 그대로: 모델에게 원본 DB 대신 tools 만 준다.

import { PermissionDenied, permName } from "./perm.js";
import { extractEvents, whenText } from "./lib/time.js";
import { parseSpend, won, KIND_NAME } from "./lib/money.js";

export const TEMPLATES = {
  schedule: { name: "일정 비서", desc: "일정을 찾아 알려 주고 넣어요", handles: ["schedule"] },
  money: { name: "가계부 비서", desc: "이번 달 수입·지출을 요약하고 장부 초안을 적어요", handles: ["money"] },
  inbox: { name: "알림 정리", desc: "안 읽은 알림을 분류해서 요약해요", handles: ["inbox"] },
  security: { name: "보안 지킴이", desc: "거부된 접근·켜진 공유를 점검해서 보안 채널에 알려요", handles: ["security"] },
  general: { name: "만능 비서", desc: "일정·가계부·알림·개인정보를 두루 맡아요", handles: ["schedule", "money", "inbox", "personal"] },
};
export const validKind = (k) => Object.hasOwn(TEMPLATES, k);
/** 직접 연결한 진짜 에이전트 (Cue · Pally · Instinct 등). 일은 에이전트가 /api/pending 으로 가져가 답한다 */
export const EXTERNAL = { name: "연결한 에이전트", desc: "직접 연결한 에이전트예요. 맡긴 일은 에이전트가 가져가서 답해요", handles: [] };
export const HOSTED = { name: "서버 호출 에이전트", desc: "넣어 둔 API 키로 서버가 그 AI 서비스를 불러 대신 답해요. 대화 내용과 켜 둔 정보가 그 회사로 전송돼요", handles: [] };
export const kindInfo = (k) => TEMPLATES[k] || (k === "external" ? EXTERNAL : k === "hosted" ? HOSTED : TEMPLATES.general);

export const EXAMPLES = {
  schedule: ["이번 주 일정 알려줘", "내일 오후 3시 치과 넣어줘"],
  money: ["이번 달 지출 요약해줘", "점심 9천원 썼어"],
  inbox: ["안 읽은 알림 정리해줘", "알림 다 읽음 처리해줘"],
  personal: ["내 주소 알려줘"],
  security: ["보안 점검해줘"],
};

// 무엇을 하려는지 읽기 (위에서부터)
function intentOf(text) {
  const t = String(text || "");
  if (/보안|점검|해킹|침입|거부된?\s*접근/.test(t)) return { area: "security", act: "check" };
  if (/(넣어|추가|잡아|등록|만들어|기록해).*$/.test(t) && extractEvents(t).length && !/원\b|원$|원\s/.test(t)) return { area: "schedule", act: "add" };
  if (/\d[\d,.]*\s*(원|천|만)/.test(t) && /(썼|샀|결제|냈|받았|들어왔|적어|기록|지출|수입)/.test(t)) return { area: "money", act: "add" };
  if (/일정|스케줄|약속|캘린더|달력|뭐\s*있/.test(t)) return { area: "schedule", act: "list" };
  if (/지출|수입|가계부|잔액|얼마|돈|썼|소비|예산/.test(t)) return { area: "money", act: "summary" };
  if (/알림|메일|문자|결제\s*알림|메시지/.test(t)) return { area: "inbox", act: /읽음/.test(t) ? "markRead" : "summary" };
  if (/주소|생일|연락처|전화|개인\s*정보|내\s*이름/.test(t)) return { area: "personal", act: "read" };
  return null;
}

function rangeOf(text, today, addDays) {
  if (/오늘/.test(text)) return [today, today, "오늘"];
  if (/내일/.test(text)) { const d = addDays(today, 1); return [d, d, "내일"]; }
  if (/다음\s*주|담주/.test(text)) return [addDays(today, 7), addDays(today, 13), "다음 7일 뒤부터 일주일"];
  if (/이번\s*달|한\s*달/.test(text)) return [today, addDays(today, 30), "앞으로 30일"];
  return [today, addDays(today, 6), "앞으로 7일"];
}

/**
 * 작업에 답하기. 돌려주는 값: {status: "done"|"denied"|"unsupported", answer, needs?}
 * tools: listEvents · addEvent · moneySummary · addTxnDraft · inboxSummary · markInboxRead · readProfile (모두 권한 검사 포함)
 */
export async function respond(agent, text, tools, ctx) {
  const tpl = TEMPLATES[agent.kind] || TEMPLATES.general;
  const intent = intentOf(text);
  if (!intent) {
    const ex = tpl.handles.flatMap(a => EXAMPLES[a] || []).slice(0, 4).map(s => `“${s}”`).join(", ");
    return { status: "unsupported", answer: `무엇을 할지 잘 모르겠어요. 이렇게 말해 보세요: ${ex}` };
  }
  if (!tpl.handles.includes(intent.area)) {
    return { status: "unsupported", answer: `저는 ${tpl.handles.map(a => ({ schedule: "일정", money: "가계부", inbox: "알림", personal: "개인정보", security: "보안 점검" })[a]).join("·")}만 맡아요. 다른 에이전트에게 맡겨 주세요.` };
  }
  try {
    switch (`${intent.area}.${intent.act}`) {
      case "schedule.list": {
        const [from, to, label] = rangeOf(text, ctx.today, ctx.addDays);
        const evs = await tools.listEvents(from, to);
        if (!evs.length) return { status: "done", answer: `${label} 동안 일정이 없어요.` };
        return { status: "done", answer: `${label} 일정 ${evs.length}개예요.\n` + evs.slice(0, 10).map(e => `· ${whenText(e)} ${e.title}${e.location ? ` (${e.location})` : ""}`).join("\n") };
      }
      case "schedule.add": {
        const found = extractEvents(text.replace(/\s*(넣어|추가해|잡아|등록해|만들어|기록해)\s*(줘|주세요|줄래|봐)?[.!~]*\s*$/, ""), ctx.now);
        const out = [];
        for (const e of found.slice(0, 3)) {
          const r = await tools.addEvent({ title: e.title, day: e.day, time: e.time, endTime: e.endTime });
          out.push(r.duplicate ? `· 이미 있어요: ${whenText(r.event)} ${r.event.title}` : `· 넣었어요: ${whenText(r.event)} ${r.event.title}`);
        }
        return { status: "done", answer: out.join("\n") || "날짜를 못 읽었어요. “12월 5일 오후 3시 회의 넣어줘”처럼 말해 주세요." };
      }
      case "money.summary": {
        const s = await tools.moneySummary();
        const top = s.byCategory.filter(c => c.kind === "out").slice(0, 3).map(c => `${c.category} ${won(c.amount)}`).join(", ");
        return { status: "done", answer: `이번 달 수입 ${won(s.month.in)}, 지출 ${won(s.month.out)}이에요.${top ? `\n많이 쓴 곳: ${top}` : ""}\n전체 잔액(테스트 계좌) ${won(s.total)}${s.drafts ? `\n확인 안 한 초안 ${s.drafts}건이 있어요.` : ""}` };
      }
      case "money.add": {
        const sp = parseSpend(text);
        if (!sp) return { status: "done", answer: "금액을 못 읽었어요. “점심 9천원 썼어”처럼 말해 주세요." };
        const t = await tools.addTxnDraft(sp);
        return { status: "done", answer: `장부 초안으로 적었어요: ${KIND_NAME[t.kind]} ${won(t.amount)} · ${t.memo} (${t.category}).\n돈 탭에서 확인하면 장부에 반영돼요.` };
      }
      case "inbox.summary": {
        const s = await tools.inboxSummary();
        if (!s.unread) return { status: "done", answer: "안 읽은 알림이 없어요." };
        const cats = s.byCategory.map(c => `${c.name} ${c.count}`).join(", ");
        return { status: "done", answer: `안 읽은 알림 ${s.unread}개예요 (${cats}).\n` + s.latest.slice(0, 5).map(i => `· [${i.categoryName}] ${i.subject}`).join("\n") };
      }
      case "inbox.markRead": {
        const n = await tools.markInboxRead();
        return { status: "done", answer: n ? `알림 ${n}개를 읽음으로 바꿨어요.` : "읽음으로 바꿀 알림이 없어요." };
      }
      case "security.check": {
        // 계정 상태 숫자만 본다(개인 데이터 없음). 결과는 보안 채널에 올린다 — 다른 에이전트와 같은 서버 규칙을 거친다
        const s = await tools.securityCheck();
        const level = s.denied24h >= 5 || s.blocked24h >= 3 ? "주의" : "괜찮아요";
        const report = `보안 점검 · ${level}\n· 최근 24시간 거부된 접근 ${s.denied24h}건\n· 최근 24시간 막힌 말(비밀값·잘못된 채널·중복) ${s.blocked24h}건\n· 켜진 정보 공유 ${s.grants}개${s.grantList ? ` (${s.grantList})` : ""}\n· 연결된 에이전트 ${s.agents}개`;
        const r = await tools.say("security", report);
        return { status: "done", answer: report + (r.ok ? (r.duplicate ? "\n(같은 점검 결과가 이미 보안 채널에 있어요)" : "\n보안 채널에 올렸어요.") : `\n보안 채널에 못 올렸어요: ${r.error}`) };
      }
      case "personal.read": {
        const p = await tools.readProfile();
        const want = /주소/.test(text) ? ["address"] : /생일/.test(text) ? ["birthday"] : /연락처|전화/.test(text) ? ["phone"] : /이름/.test(text) ? ["name"] : ["name", "birthday", "address", "phone"];
        const label = { name: "이름", birthday: "생일", address: "주소", phone: "연락처" };
        return { status: "done", answer: want.map(k => `${label[k]}: ${p[k] || "(비어 있음)"}`).join("\n") };
      }
    }
  } catch (e) {
    if (e instanceof PermissionDenied) {
      return { status: "denied", needs: { area: e.area, mode: e.mode }, answer: e.reason ? e.message : `${permName(e.area, e.mode)} 권한이 없어서 할 수 없어요. 설정 → 정보 공유에서 ${agent.name}에게 ${permName(e.area, e.mode)}를 켜 주세요.` };
    }
    throw e;
  }
  return { status: "unsupported", answer: "아직 못 하는 일이에요." };
}
