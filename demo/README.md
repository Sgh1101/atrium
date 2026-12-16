# Atrium 웹 데모 (Vercel)

실제 앱 화면(`public/`)을 그대로 쓰고, 서버 대신 **브라우저 안의 가짜 서버**가 답하는 체험용 정적 사이트입니다.
실제 서버·AI·은행·메일에는 연결하지 않습니다. 입력한 내용은 그 브라우저의 localStorage(`atrium-demo-v1`)에만 남습니다.

- 테스트 계정: `demo` / `atrium1234`
- `/` 소개 페이지(해 볼 것 9가지, 작동 방식, 데모와 실제 앱 비교)
- `/app.html` 실제 앱 화면 + 가짜 서버

## 구조

| 파일 | 하는 일 |
|---|---|
| `build.mjs` | `demo/dist/` 생성. `public/index.html` → `app.html`로 복사하며 `app.js`보다 먼저 `/demo/server.js`를 싣는다 |
| `mock/server.js` | `fetch('/api/…')`를 가로채 답하는 가짜 서버. 권한·비밀값·채널 규칙은 `src/`의 실제 규칙 코드(`agents.js`, `perm.js`, `channels.js`, `inbox.js`)를 복사해 그대로 실행 |
| `mock/friends.js` | 친구 · AI 일정 맞추기. 계정이 하나뿐이라 체험 친구(지우) 쪽 답장·빈 시간·확정을 흉내(규칙은 `src/parity/friends.js` 와 같음) |
| `mock/replies.js` | 체험 비서(아라·모리)·API 키 비서의 **미리 쓴 예시 답** (실제 앱은 여기서 AI를 부름) |
| `mock/demo-ui.js`, `mock/demo.css` | 잠금 화면 테스트 계정 상자, 상단 "웹 데모" 띠 |
| `fixtures.json` | `record.mjs`가 로컬 서버(`npm run dev`)에서 녹화한 체험 데이터 |
| `check-shapes.mjs` | 가짜 서버의 GET 응답 모양이 녹화한 실제 응답과 같은지 비교 |
| `e2e.mjs` | 소개 페이지의 체험 시나리오를 화면에서 눌러 보는 점검 |

## 다시 만들기 · 점검 · 배포

```bash
npm run demo:record          # (API 모양이 바뀌었을 때) npm run dev 를 켠 상태에서 다시 녹화
npm run demo:build           # demo/dist 생성
npx serve demo/dist -l 5050  # 아무 정적 서버
node demo/check-shapes.mjs http://localhost:5050
node demo/e2e.mjs http://localhost:5050
# 배포: Vercel 프로젝트 설정 — 빌드 명령 node demo/build.mjs, 설치 생략, 출력 demo/dist (VERCEL=1 이면 .vercel/output 도 만든다)
```

앱의 API 응답 모양이 바뀌면 `check-shapes.mjs`가 먼저 알려 줍니다. 그때 `mock/server.js`의 해당 핸들러를 맞추세요.
