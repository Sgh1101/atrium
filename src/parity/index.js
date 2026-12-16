// 기존 허브(chattttt) 기능을 영역별 파일로 나눠 붙이는 곳. 공용 파일(app.js)은 여기 한 줄씩만 부른다.
import * as dm from "./dm.js";
import * as rooms from "./rooms.js";
import * as board from "./board.js";
import * as agentapi from "./agentapi.js";
import * as account from "./account.js";
import * as integrations from "./integrations.js";
import * as friends from "./friends.js";
import * as money from "./money.js";

export const PARITY_AREAS = [dm, rooms, board, agentapi, account, integrations, friends, money];
/** 다른 계정(App DO)에서 온 친구 내부 요청 */
export async function parityInternal(app, c, p, headers, b) { return friends.internal(app, c, p, headers.get("x-atrium-from"), decodeURIComponent(headers.get("x-atrium-from-name") || ""), b); }
/** 일정을 넣고·고치고·확정한 뒤("save") 또는 지우기 직전("delete"): 구글 캘린더 쓰기(켠 경우만). 기다리지 않고, 실패해도 일정 저장은 그대로 */
export function parityEventChanged(app, kind, id) {
  try { const job = integrations.onEventChange(app, kind, id); if (job) { const j = job.catch(e => console.error("parity event push", e)); if (app.ctx?.waitUntil) app.ctx.waitUntil(j); } } catch (e) { console.error("parity eventChanged", e); }
}
/** 장부 줄을 확정(posted)한 뒤: 노션 가계부에 추가(쓰기 켠 경우만). 기다리지 않음 */
export function parityTxnPosted(app, id) {
  try { const job = integrations.onTxnPosted(app, id); if (job) { const j = job.catch(e => console.error("parity txn push", e)); if (app.ctx?.waitUntil) app.ctx.waitUntil(j); } } catch (e) { console.error("parity txnPosted", e); }
}
/** 탈퇴 직전: 친구들에게 알림(실패해도 계속) */
export async function parityBeforeDelete(app) { try { await friends.beforeDelete(app); } catch (e) { console.error("parity beforeDelete", e); } }
export function parityMigrate(app) { for (const a of PARITY_AREAS) a.migrate?.(app); }
export async function parityRoute(app, c) { for (const a of PARITY_AREAS) { const r = await a.route?.(app, c); if (r) return r; } return null; }
export async function parityAgentRoute(app, c) { for (const a of PARITY_AREAS) { const r = await a.agentRoute?.(app, c); if (r) return r; } return null; }

// ---------- 공용 코드(app.js)가 부르는 연결점 ----------
import { dmPendingFor } from "./dm.js";
import { roomPendingFor } from "./rooms.js";
import { boardPendingFor } from "./board.js";
import { onMessage as accountOnMessage } from "./account.js";

/** 답할 목록(/api/agent/pending)에 붙일 개인톡·단톡 항목. 실패해도 기존 목록은 그대로 */
export function parityPending(app, a) {
  const out = [];
  try { for (const x of dmPendingFor(app, a)) out.push({ ...x, id: x.ref || `dm-${x.id}` }); } catch (e) { console.error("parity pending dm", e); }
  try { out.push(...roomPendingFor(app, a)); } catch (e) { console.error("parity pending rooms", e); }
  return out;
}
/** 답할 목록 맨 앞에 둘 결재·토론 차례(시간 제한이 있어서 먼저). 실패해도 기존 목록은 그대로 */
export function parityPriority(app, a) {
  try { return boardPendingFor(app, a); } catch (e) { console.error("parity pending board", e); return []; }
}
/** say() 가 글을 넣은 뒤: 닫아도 오는 알림 (기다리지 않음) */
export function parityOnMessage(app, row) {
  try { const job = accountOnMessage(app, row); if (job && app.ctx?.waitUntil) app.ctx.waitUntil(job); else if (job?.catch) job.catch(() => {}); } catch (e) { console.error("parity onMessage", e); }
}
// 내보내기: 영역 표 전부(비밀값 열은 뺀다). 키·해시는 내보내지 않는다
const EXPORT_DROP = { acct_keys: null, acct_devices: ["hash"], acct_push: ["p256dh", "auth", "endpoint"] };
const PREFIXES = ["dm_", "room_", "board_", "aa_", "acct_", "intg_", "fr_"];
const parityTables = (app) => app.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map(r => r.name).filter(n => PREFIXES.some(p => n.startsWith(p)));
export function parityExport(app) {
  const out = {};
  for (const t of parityTables(app)) {
    if (EXPORT_DROP[t] === null || /secret|token|cipher|enc/.test(t)) continue;
    const drop = EXPORT_DROP[t] || [];
    out[t] = app.sql.exec(`SELECT * FROM ${t}`).toArray().map(r => { const o = { ...r }; for (const k of Object.keys(o)) if (drop.includes(k) || /secret|token|cipher|_enc$|^enc_|key_enc|hash/.test(k)) delete o[k]; return o; });
  }
  return out;
}
// 초기화: 대화·방·결재·토론·소개·금고 링크는 비우고, 기기 코드·푸시 구독·푸시 키·연동 설정·친구 관계(상대 계정에도 있음)는 둔다. 고정 단톡은 migrate 가 다시 만든다
const RESET_KEEP = ["acct_devices", "acct_push", "acct_keys", "fr_friends"];
export function parityReset(app) {
  for (const t of parityTables(app)) if (!RESET_KEEP.includes(t) && !t.startsWith("intg_")) app.sql.exec(`DELETE FROM ${t}`);
  try { app.sql.exec(`DELETE FROM sqlite_sequence WHERE name IN (${parityTables(app).map(() => "?").join(",") || "''"})`, ...parityTables(app)); } catch {}
  app.sql.exec("DELETE FROM meta WHERE k LIKE 'board_%'");
  app.sql.exec("DELETE FROM intg_gmap"); // 일정 번호를 1부터 다시 세므로 옛 구글 짝이 새 일정에 붙지 않게
  parityMigrate(app);
}
