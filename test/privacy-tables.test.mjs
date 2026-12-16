// 처리방침 대조: 서버가 만드는 표마다 처리방침(public/privacy.html)에 그 데이터 설명이 있는지 본다.
// 새 표를 만들면 아래 MAP 에 "처리방침의 어느 말이 이 표를 설명하는지"를 적어야 시험이 통과한다(처리방침 누락 재발 막기).
// 개인정보가 아닌 표(설정값·짝 번호·순위 등)는 NONE 에 이유와 함께.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const MAP = {
  users: "아이디", sessions: "로그인 세션", consents: "동의 기록", credentials: "패스키 공개키", challenges: "패스키 공개키",
  google_links: "구글 계정 고유 번호", fails: "잘못된 로그인", friend_codes: "친구 코드", reports: "AI 답 신고",
  events: "일정", txns: "장부", accounts: "계좌 이름", inbox: "알림함", profile: "개인정보 칸", tasks: "맡긴 일",
  agents: "에이전트 이름", connect_codes: "에이전트 연결 코드", grants: "정보 공유", audit: "보안 기록",
  messages: "에이전트 대화", room_msgs: "에이전트 대화", room_rooms: "에이전트 대화", room_members: "에이전트 대화",
  dm_msgs: "개인톡", dm_read: "개인톡", board_debates: "토론", board_debate_msgs: "토론", board_approvals: "결재",
  legacy_msgs: "기존 허브", hosted_agents: "API 키", hosted_jobs: "API 키", hosted_usage: "API 키",
  intg_conns: "연결용 토큰", intg_ext: "구글 캘린더·노션에서 읽어 온", intg_nbal: "계좌 잔액", intg_gmap: "구글 일정의 짝 번호",
  acct_push: "웹 푸시 구독", acct_devices: "기기 연결 코드", acct_keys: "에이전트 코드", acct_links: "금고 링크",
  fr_friends: "친구의 Atrium 이름", fr_msgs: "친구와 나눈 글", fr_read: "친구와 나눈 글", fr_meets: "약속 맞추기 기록",
};
const NONE = {
  meta: "서버 내부 설정값", topic_rules: "주제 켜고 끄기 설정", speak: "에이전트가 말할 수 있는 채널 설정",
  dm_alias: "에이전트 부르는 별명", aa_profiles: "에이전트 역할 설명(이용자가 쓴 글이지만 에이전트 설명)", board_ranks: "에이전트 순위",
  intg_event_cats: "일정 종류 규칙", intg_holidays: "공휴일(공개 데이터)",
};

const files = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === "tests" ? [] : files(p)) : p.endsWith(".js") ? [p] : []; });
const tables = [...new Set(files("src").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/CREATE TABLE (?:IF NOT EXISTS )?([a-z_0-9]+)/g)].map((m) => m[1])))].sort();
const html = readFileSync("public/privacy.html", "utf8").replace(/<[^>]+>/g, "");

test("서버의 모든 표가 처리방침 대조표(MAP/NONE)에 있다", () => {
  const missing = tables.filter((t) => !(t in MAP) && !(t in NONE));
  assert.deepEqual(missing, [], `새 표는 test/privacy-tables.test.mjs 에 적고, 개인정보면 처리방침에 설명을 넣으세요: ${missing.join(", ")}`);
});
test("대조표의 말이 처리방침에 실제로 있다", () => {
  const absent = Object.entries(MAP).filter(([t]) => tables.includes(t)).filter(([, w]) => !html.includes(w)).map(([t, w]) => `${t} → "${w}"`);
  assert.deepEqual(absent, [], `처리방침에 설명이 없음: ${absent.join(" · ")}`);
});
