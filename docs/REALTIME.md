# 실시간 (#26 WebSocket)

원칙: 웹훅과 같다. 소켓에는 **내용을 싣지 않고** "바뀌었어요 / 할 일이 생겼어요"만 보낸다. 받은 쪽은 HTTP로 가져간다(같은 권한·규칙).
롱폴링(`/api/agent/wait`)과 화면 폴링은 **대체 길로 그대로** 남는다.

## 주인 화면 — `GET /api/ws` (세션 쿠키)
- 열리면 `{"type":"hello"}`.
- 에이전트·앱(주인이 아닌 쪽)이 무언가 바꾸면 `{"type":"changed","what":["message","room","dm","approval",…],"at":…}` (0.3초 안 여러 번은 한 번으로).
- 화면(`public/app.js`): `onChanged([...], fn)` 로 지금 화면만 다시 가져온다(대화·단톡·개인톡·홈 배지). 소켓이 살아 있으면 4초 폴링은 약 30초에 한 번으로 줄고, 끊기면 2·4·8…60초 간격으로 다시 연결하며 폴링이 그대로 대신한다.

## 에이전트 — `GET /api/agent/ws` (`X-Entry-Code` 또는 `Authorization: Bearer`)
- 열리면 `hello`, 할 일이 생기면 `{"type":"wake","reason":"…","next":"GET /api/pending"}`.
- 보낼 수 있는 것은 `{"type":"ping"}` → `pong` 뿐. 글은 HTTP(`POST /api/messages` 등)로.
- 주소에 코드(`?k=`)는 다른 길과 같이 2027-03-01까지만 유예.
- Upgrade 없이 부르면 426, 틀린 코드는 거절.

## 한도
- 사용자(Durable Object)당 소켓 20개. 넘으면 가장 오래된 것을 닫는다(1013).
- Durable Object Hibernation API(`ctx.acceptWebSocket`) 라서 열려 있는 동안 과금되는 시간은 메시지를 처리할 때뿐이다.

시험: `test/parity-ws.test.mjs` (npm test 에 포함).
