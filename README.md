# Atrium (아트리움)

에이전트 여러 개를 연결·교체하면서 **일정 · 돈 · 알림**을 한곳에서 관리하는 올인원 앱 (chattttt 후속).

> **지금 상태**: Cloudflare Workers 에 배포해서 쓰는 출시 준비 단계예요. 이용자가 고르면 실제 AI 회사 API·외부 에이전트·구글 캘린더·노션에 연결해요(모두 선택, 기본 꺼짐). 보내는 곳은 처리방침 4·5조.
> 송금·결제·메일 보내기 같은 바깥 행동은 하지 않아요. 시험·스크린샷 데이터는 가짜이고 `[테스트]` 표시를 붙여요.

## 실행

```bash
npm install
npm run dev          # http://localhost:8787
```

처음 열면 **주인 코드**(8자 이상)를 만들어요. 처음 설정은 localhost 에서만 할 수 있어요. 데이터는 `.wrangler/state` 에 저장되고, 설정 → "테스트 데이터 초기화"로 처음 상태로 돌아가요.

필요한 것: Node 20+ (Cloudflare 계정 필요 없음, `wrangler dev --local`).

## 기능

| 탭 | 하는 일 |
|---|---|
| 홈 | 다가오는 일정 · 이번 달 돈 · 안 읽은 알림 · 에이전트 상태 · 최근 맡긴 일 · 켜진 공유와 거부된 접근 수 |
| 에이전트 | 추가(일정 비서 · 가계부 비서 · 알림 정리 · 만능 비서) · 이름 · 일시정지 · **교체** · **연결 해제** · 일 맡기기와 답변 · 작업함 |
| 일정 | 달력 / 목록 · 넣기/고치기/지우기 · 알림(몇 분 전, 화면 안) · 같은 일정 막기 · 알림에서 만든 초안 확인 |
| 돈 | 테스트 계좌 잔액 · 이번 달 수입/지출 · 분류별 · 장부(수입·지출·이체) · 초안 확인 |
| 알림함 | 테스트 메일·결제·문자 · 분류 · 읽음 · **장부 초안 / 일정 초안 만들기** · "테스트 알림 받기" |
| 설정 | **정보 공유**(에이전트별 영역 × 보기/수정, 기본 꺼짐, 즉시 철회) · **기록**(권한 변경·열람·수정·거부) · 개인정보(테스트) · 연동(자리표시자) · 화면 · 초기화 · 잠그기 |

예) 일정 비서에게 "이번 주 일정 알려줘" → **권한이 없어서 거부** → [정보 공유에서 "일정 보기" 켜기] → 다시 맡기면 답함. 거부·허용·열람이 모두 기록에 남아요.

## 시험 · 점검

```bash
npm test             # 순수 함수 8개 + API 64개 (서버를 새로 띄워서 시험하고 끔)
npm run review       # 보안 규칙 정적 검사 + 아래 시험 전부 
npm run test:ui      # 화면 38개: 휴대폰·넓은 화면에서 눌러 보기, 접근성(axe), CSP 위반, 오류·세션 만료 상태 → screenshots/
```
`test:ui` 는 Playwright 가 필요해요: `npm i -D playwright && npx playwright install chromium`

## 구조

```
src/index.js      진입점: /api/* → Durable Object, 나머지 → public/
src/app.js        서버(DO + SQLite): 세션 · guard(권한) · 기록 · 에이전트 · 일정 · 돈 · 알림함 · 에이전트 API
src/perm.js       영역·모드·PermissionDenied
src/agents.js     가짜 에이전트 respond(task, tools) — tools 는 권한 검사를 거친 함수만
src/inbox.js      테스트 알림 묶음 · 분류 규칙
src/seed.js       테스트 데이터
src/lib/          time(날짜·시간 읽기, 같은 일정) · money(금액·분류·결제 알림 읽기) · crypto
public/           화면 (바닐라 JS, 인라인 스크립트 없음, CSP)
docs/             DESIGN(조사·흐름·권한) · SECURITY(보안·최소 권한) · MCP(연결 안내) · KEY-ROTATION(키 교체)
scripts/review.mjs  점검 명령
```

## chattttt 에서 가져온 것

한국어 날짜·시간 읽기(`extractEvents`), 같은 일정 판정(`sameEvent`), 일정 종류 짐작, 금액 읽기(`parseWon`), 가계부 분류 짐작, 한국 시간 도우미, `safeEqual`·`sha256hex`·틀리면 잠금, 디자인 토큰. 자세한 조사와 바꾼 점: [docs/DESIGN.md](docs/DESIGN.md)

## 다음 단계

보안상 아직 미완성인 것과 실서비스 구조: [docs/SECURITY.md](docs/SECURITY.md)
