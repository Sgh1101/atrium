// 디자인 영역(#41 권한 배지) 시험: 화면 배지가 기대는 서버 모양을 확인한다.
//   /api/agents 의 modes = { read, write }, 에이전트마다 grants = [{ area, mode }] (기본 없음 → "권한 없음")
//   켜고 끄면 /api/agents · /api/agents/:id · /api/home 에 바로 반영 → 배지 등급(없음·보기만·직접 변경 가능)이 맞게 바뀜
//   화면 코드(public/app.js)의 배지 등급 이름·아이콘이 정해진 대로 있는지(색만으로 구분하지 않기)
import { readFileSync } from "node:fs";
import { startServer, client } from "./server.mjs";

const srv = await startServer();
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "  ← " + (typeof extra === "string" ? extra : JSON.stringify(extra)).slice(0, 400)}`); };
// 화면(public/app.js grantLevel)과 같은 규칙
const level = (grants) => !grants.length ? "none" : grants.some(g => g.mode !== "read") ? "write" : "read";

try {
  const A = client(srv.url);
  const consent = { terms: true, privacy: true, age14: true };
  let r = await A.call("/api/auth/signup/password", { method: "POST", body: { name: "배지", login: "badge1", password: "badge-pass-word9", consent } });
  check("가입", r.status === 200, r.data);

  r = await A.call("/api/agents");
  check("modes 는 read(보기)·write(수정) 두 가지 — 배지 등급의 기준", r.status === 200 && JSON.stringify(Object.keys(r.data.modes)) === '["read","write"]' && r.data.modes.read === "보기" && r.data.modes.write === "수정", r.data.modes);
  check("areas 에 이름이 있음(배지 title 의 영역별 내용)", Object.values(r.data.areas).every(a => typeof a.name === "string" && a.name), r.data.areas);
  const ag = r.data.agents.find(a => a.status === "active");
  check("새 에이전트는 grants 가 빈 배열 → '권한 없음'", Array.isArray(ag?.grants) && level(ag.grants) === "none", ag);

  r = await A.call(`/api/agents/${ag.id}/grants`, { method: "PUT", body: { area: "schedule", mode: "read", on: true } });
  check("보기 켜기 → grants [{area,mode}] · '보기만'", r.status === 200 && r.data.agent.grants.length === 1 && r.data.agent.grants[0].area === "schedule" && r.data.agent.grants[0].mode === "read" && level(r.data.agent.grants) === "read", r.data);

  r = await A.call(`/api/agents/${ag.id}/grants`, { method: "PUT", body: { area: "money", mode: "write", on: true } });
  check("수정 하나라도 켜기 → '직접 변경 가능'", r.status === 200 && level(r.data.agent.grants) === "write", r.data);

  const one = await A.call(`/api/agents/${ag.id}`), home = await A.call("/api/home");
  check("프로필(/api/agents/:id)에도 같은 grants", level(one.data.agent.grants) === "write" && one.data.agent.grants.length === 2, one.data.agent);
  check("홈(/api/home) 에이전트에도 grants", level(home.data.agents.find(a => a.id === ag.id).grants) === "write");

  r = await A.call(`/api/agents/${ag.id}/grants`, { method: "DELETE" });
  check("모두 끄기 → 다시 '권한 없음'", r.status === 200 && level(r.data.agent.grants) === "none", r.data);

  r = await A.call("/api/agents/connect", { method: "POST", body: { name: "Cue" } });
  check("연결 코드 만들 때 에이전트도 grants 빈 배열(연결 창 배지 '권한 없음')", r.status < 300 && Array.isArray(r.data.agent.grants) && level(r.data.agent.grants) === "none", r.data);

  const ui = readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  check("화면: 배지 글자 4가지(권한 없음·보기만·초안만 작성·직접 변경 가능)", ["권한 없음", "보기만", "초안만 작성", "직접 변경 가능"].every(t => ui.includes(`"${t}"`)));
  check("화면: 배지 아이콘(lock·eye·draft·pen)이 index.html 에 있음", ["i-lock", "i-eye", "i-draft", "i-pen"].every(i => html.includes(`id="${i}"`)));
} catch (e) {
  fail++; console.error("✗ 시험 중 오류:", e);
} finally {
  await srv.stop();
}
console.log(`\n${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
