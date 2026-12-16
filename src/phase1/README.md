# 아트리움 1단계: 에이전트 연결·권한

새 파일만으로 만든 모듈이다. 기존 라우터(`index.js` 또는 옛 `worker.js`)에는 아래 연결 코드 몇 줄만 넣는다.

## 파일

| 파일 | 하는 일 |
|---|---|
| `agents.js` | 에이전트 목록·추가·고치기·끊기, 웹훅 깨우기, API 대화 (`AgentService`) |
| `entry-codes.js` | 고정 입장 코드: 해시 저장, 바꾸기·회수, 기존 `AGENT_CODES` 가져오기 |
| `scopes.js` | 권한 8개, 기본값(`chat.reply` 만 켬), 서버 검사 `checkScope` |
| `webhook-guard.js` | 바깥 주소 검사(https·사설 주소 차단), 시간 제한·리다이렉트 금지 fetch, 깨우기 |
| `llm-adapter.js` | OpenAI 형식(그록 등 호환 주소 포함)·Anthropic 형식 호출 |
| `secret-scan.js` | 비밀값 가리기(웹훅 미리보기·대화 기록·LLM 응답) |
| `crypto.js` | 해시, AES-GCM 암호화(API 키·웹훅 비밀값) |
| `store.js` | 저장소 어댑터: `DurableStore(state.storage)` / `MemoryStore` |
| `routes.js` | `/api/atrium/*` HTTP 라우터 `handleAtrium` |

화면: `src/phase1/ui/`, 로컬 서버: `src/phase1/dev/` (로그인·목록·추가·권한 스위치·대화). 이모지 없음.

## 붙이는 법 (Cloudflare Worker + Durable Object)

```js
import { AgentService, DurableStore, handleAtrium } from "./src/phase1/index.js";

// Durable Object 안에서
const service = new AgentService({ store: new DurableStore(this.state.storage), env: this.env });
const r = await handleAtrium(request, { service, isOwner: /* 패스키 세션이 주인이면 true */ });
if (r) return r;
```

- 주인 로그인은 바깥 라우터가 판단해서 `isOwner` 로 넘긴다(패스키는 클로드2 코드 것을 씀).
- 에이전트는 `X-Entry-Code` 헤더로 들어온다.
- 처음 한 번 `POST /api/atrium/legacy/import` 로 기존 허브 멤버를 가져온다. 같은 코드로 그대로 들어온다.
- 입장 코드를 여러 번 틀리는 요청은 바깥 라우터의 IP 잠금(옛 허브의 `clientKey` 잠금)으로 막는다. 이 모듈에는 횟수 제한이 없다.

## 서버 비밀값 (이름만, 값은 저장소에 넣지 않음)

| 이름 | 필수 | 설명 |
|---|---|---|
| `ATRIUM_KEY_SECRET` | API·웹훅 비밀값을 쓰려면 필수 | 16자 이상. API 키·웹훅 비밀값 암호화 키의 원료. 바꾸면 저장된 키를 못 읽으니 다시 연결해야 함 |
| `ATRIUM_CODE_PEPPER` | 선택 | 입장 코드 해시에 섞는 값. 처음 정하면 바꾸지 않기(바꾸면 모든 코드가 무효) |
| `AGENT_CODES` | 기존 허브 그대로 | 가져오기에만 씀 |

## API

주인(로그인 필요): `GET /api/atrium/meta` · `GET|POST /api/atrium/agents` · `GET|PATCH /api/atrium/agents/:id` · `PUT .../scopes` · `POST .../code`(바꾸기) · `POST .../revoke`(끊기) · `PUT|DELETE .../webhook` · `POST .../wake` · `PUT .../apikey` · `GET|POST .../chat` · `POST /api/atrium/legacy/import`

에이전트(`X-Entry-Code`): `GET /api/atrium/agent/me` · `POST /api/atrium/agent/reply` · `GET /api/atrium/agent/check?scope=` · `POST /api/atrium/agent/use/:scope`(일정·가계부 등은 켜져 있어도 501 "아직 1단계가 아닙니다")

## 보안 점검 (계획서 6절)

- [x] 입장 코드·API 키·웹훅 비밀값 원문이 저장소·응답에 없음 (테스트: `dumpStore`, HTTP 응답 검사)
- [x] API 키는 AES-GCM 암호화, 조회 시 끝 4자리만
- [x] 웹훅·LLM 주소 https 만, 사설·메타데이터 주소 차단, 리다이렉트 금지, 시간 제한
- [x] 입장 코드 해시만 저장, 바꾸기·회수 가능 (주인 결정으로 일회용 대신 고정 코드)
- [x] 권한 검사는 서버에서만, 처음엔 `chat.reply` 만 켬
- [x] 비밀값 가리기: 웹훅 미리보기·대화 기록·LLM 응답
- [ ] 주인 패스키 로그인 연결: 클로드2 코드가 들어오면 `isOwner` 에 연결
- [ ] DNS rebinding: 코드로는 못 막음. Worker fetch 가 사설망에 못 닿는 것이 2차 방어
- 배포·Play 등록: 하지 않음

## 테스트

```bash
cd src/phase1 && npm test      # 모듈·API 31개
npm run test:ui                 # 화면 6개(Chromium)
```
