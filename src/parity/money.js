// 내 장부 계좌 고치기·지우기 (phase1 에서 옮겨 옴). 계좌는 모두 테스트 계좌: 실제 은행·카드와 연결하지 않는다.
//   PATCH /api/accounts/:id {name?, type?, opening?} · DELETE /api/accounts/:id (내역이 하나도 없을 때만)
import { parseWon } from "../lib/money.js";

const OWNER = { type: "owner", id: null, name: "나" };
const oneLine = (s, n) => String(s ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, n);
const intId = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

function editAccount(app, c, id, b) {
  const r = app.sql.exec("SELECT * FROM accounts WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw new c.HttpError(404, "없는 계좌예요");
  const name = b.name === undefined ? r.name : oneLine(b.name, 30); if (!name) throw new c.HttpError(400, "계좌 이름을 적어 주세요");
  if (/\d{6,}/.test(name)) throw new c.HttpError(400, "계좌 이름에 계좌 번호는 넣지 마세요");
  const type = b.type === undefined ? r.type : ["cash", "bank", "card"].includes(b.type) ? b.type : null; if (!type) throw new c.HttpError(400, "종류는 은행 · 카드 · 현금 중 하나예요");
  const opening = b.opening === undefined ? r.opening : b.opening === "" || b.opening == null ? 0 : parseWon(b.opening); if (!Number.isFinite(opening)) throw new c.HttpError(400, "시작 잔액은 숫자예요");
  if (name !== r.name) {
    if (app.sql.exec("SELECT 1 FROM accounts WHERE name = ? AND id != ?", name, r.id).toArray()[0]) throw new c.HttpError(409, "같은 이름의 계좌가 있어요");
    if (app.sql.exec("SELECT 1 FROM txns WHERE source = 'notion' AND (account_id = ? OR to_account_id = ?) LIMIT 1", r.id, r.id).toArray()[0]) throw new c.HttpError(400, "노션에서 가져온 줄이 있는 계좌라 이름은 노션에서 바꿔 주세요");
  }
  app.sql.exec("UPDATE accounts SET name = ?, type = ?, opening = ? WHERE id = ?", name, type, opening, r.id);
  app.audit(OWNER, "accounts.update", { area: "money", target: r.id, detail: `${r.name}${name !== r.name ? ` → ${name}` : ""} · 시작 잔액 ${opening}원` });
  return r.id;
}
function deleteAccount(app, c, id) {
  const r = app.sql.exec("SELECT * FROM accounts WHERE id = ?", intId(id) || 0).toArray()[0]; if (!r) throw new c.HttpError(404, "없는 계좌예요");
  const n = app.sql.exec("SELECT COUNT(*) AS n FROM txns WHERE account_id = ? OR to_account_id = ?", r.id, r.id).one().n;
  if (n) throw new c.HttpError(409, `이 계좌에 내역이 ${n}개 있어서 지울 수 없어요. 내역을 먼저 지우거나 옮겨 주세요`);
  app.sql.exec("DELETE FROM accounts WHERE id = ?", r.id);
  app.audit(OWNER, "accounts.delete", { area: "money", target: r.id, detail: r.name });
  return r.id;
}
export async function route(app, c) {
  const { p, M, b, json } = c;
  const m = p.match(/^\/api\/accounts\/(\d+)$/); if (!m) return null;
  if (M === "PATCH") return json({ id: editAccount(app, c, m[1], b), accounts: app.accountsWithBalance() });
  if (M === "DELETE") return json({ deleted: deleteAccount(app, c, m[1]), accounts: app.accountsWithBalance() });
  return null;
}
