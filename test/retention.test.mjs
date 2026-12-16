// [클로드1] 보관 기간 시험 : 처리방침 "보안 기록(감사 기록) 1년 뒤 지웁니다", "AI 답 신고 1년 뒤 지웁니다"
//   서버를 1년 기다릴 수 없으니, Durable Object 의 지우는 메서드(App.pruneAudit · Auth.pruneReports)를
//   node 내장 SQLite 위에서 직접 부른다. 표는 소스 코드의 CREATE TABLE 문을 그대로 꺼내 만든다(이름이 바뀌면 시험이 깨지게).
//   "cloudflare:workers" 는 test/stubs 의 가짜로 바꿔 부른다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

register(new URL("./stubs/loader.mjs", import.meta.url).href);
const { App } = await import("../src/app.js");
const { Auth } = await import("../src/auth.js");

const DAY = 86400000;
const createOf = (file, table) => {
  const src = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  const m = src.match(new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\([\\s\\S]*?\\)(?=`\\)|\"\\))"));
  assert.ok(m, `${file} 에서 ${table} 표 만드는 문장을 못 찾음`);
  return m[0];
};
/** Durable Object 의 this.sql 과 같은 모양(exec → toArray/one) */
const fakeSql = (db) => ({
  exec(q, ...args) {
    const rows = db.prepare(q).all(...args);
    return { toArray: () => rows, one: () => { if (rows.length !== 1) throw new Error("one(): " + rows.length); return rows[0]; } };
  },
});
const make = (Cls, tables) => {
  const db = new DatabaseSync(":memory:");
  for (const [file, t] of tables) db.exec(createOf(file, t));
  const o = Object.create(Cls.prototype);
  o.sql = fakeSql(db);
  return o;
};

test("보안 기록(audit): 1년 지난 것만 지움, 하루 한 번만 돎", () => {
  const app = make(App, [["app.js", "meta"], ["app.js", "audit"]]);
  const now = Date.now();
  const add = (ts, detail) => app.sql.exec("INSERT INTO audit(ts,actor,actor_name,action,result,detail) VALUES(?,?,?,?,?,?)", ts, "owner", "[테스트] 주인", "test.event", "ok", detail);
  add(now - 400 * DAY, "[테스트] 400일 전");
  add(now - 366 * DAY, "[테스트] 366일 전");
  add(now - 364 * DAY, "[테스트] 364일 전");
  add(now - 1000, "[테스트] 방금");
  app.pruneAudit();
  const left = app.sql.exec("SELECT detail FROM audit ORDER BY ts").toArray().map(r => r.detail);
  assert.deepEqual(left, ["[테스트] 364일 전", "[테스트] 방금"]);
  assert.ok(+app.meta("audit_pruned") > 0, "마지막으로 지운 시각을 남김");
  // 하루 안에 다시 부르면 돌지 않음(매 요청마다 지우지 않게)
  add(now - 500 * DAY, "[테스트] 다시 넣은 오래된 것");
  app.pruneAudit();
  assert.equal(app.sql.exec("SELECT COUNT(*) AS n FROM audit").one().n, 3);
  // 하루가 지났으면 다시 돎
  app.meta("audit_pruned", Date.now() - DAY - 1000);
  app.pruneAudit();
  assert.equal(app.sql.exec("SELECT COUNT(*) AS n FROM audit").one().n, 2);
});

test("AI 답 신고(reports): 1년 지난 것은 처리 여부와 상관없이 지움", () => {
  const auth = make(Auth, [["auth.js", "reports"]]);
  const now = Date.now();
  const add = (id, ago, status) => auth.sql.exec("INSERT INTO reports(user_id,place,msg_id,text,reason,created_at,status) VALUES(?,?,?,?,?,?,?)",
    "u-test", "dm", id, "[테스트] 신고된 답", "wrong", now - ago, status);
  add(1, 400 * DAY, "open");
  add(2, 366 * DAY, "done");
  add(3, 364 * DAY, "open");
  add(4, 1000, "open");
  auth.pruneReports(now);
  assert.deepEqual(auth.sql.exec("SELECT msg_id FROM reports ORDER BY msg_id").toArray().map(r => r.msg_id), [3, 4]);
});
