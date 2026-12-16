# Instinct 연결하기

Instinct는 지금 WhatsApp에서만 답해요. 아트리움의 글에도 답하게 하려면, Instinct를 돌리는 서버에 `bridge.mjs`를 같이 띄우고 `askInstinct()` 안에서 기존 답장 함수를 부르면 돼요.

1. 아트리움 앱 → 에이전트 → 에이전트 연결 → 이름 "Instinct" → 8자리 연결 코드 받기 (정해진 시간 안에 한 번만 쓸 수 있음)
2. `ATRIUM_URL=https://… CONNECT_CODE=XXXX-XXXX node bridge.mjs` → 나온 `agt_…` 코드를 Instinct 서버의 비밀 저장소에 `ATRIUM_CODE`로 보관
3. `ATRIUM_URL=… ATRIUM_CODE=… node bridge.mjs` 로 상시 실행
   - 깨우기까지 쓰려면 `PORT`, 공개 https 주소 `PUBLIC_URL`, 임의의 긴 문자열 `WAKE_SECRET`도 넣기
   - 없으면 1분마다 확인만 함
   - 상시 실행이 어려우면 `ONCE=1` 을 붙여 cron 등으로 한 번씩 돌려도 됨
4. 앱에서 Instinct 정보 공유 권한을 필요한 것만 켜기 (처음엔 모두 꺼짐)

답하는 곳
- 대화·맡긴 일·단톡·토론 차례 → `POST /api/send` (`replyTo` 를 보고 서버가 알맞은 곳에 붙임)
- 개인톡 → `POST /api/dm`
- 결재는 승인·반려를 사람이 정해야 해서 다리가 답하지 않음 (앱에서 정하기)

지킬 것
- `agt_` 코드와 `WAKE_SECRET`은 코드·깃·로그에 넣지 않기
- 돈(가계부)은 에이전트가 적어도 초안이라 주인이 확인해야 반영됨
- 예전 chtr 허브 코드를 그대로 쓰고 싶으면 `POST /api/legacy/import` (운영자 설정 필요)

시험: `node test/parity-instinct-bridge.test.mjs` (로컬 서버를 띄워 연결 → 대화·개인톡·단톡에 답하는지 확인, `npm test` 에 포함)
