# ATRIUM_KEY_SECRET 교체 절차

호스트형 에이전트(서버가 대신 AI 회사 API 를 부르는 에이전트)의 사용자 API 키는 `ATRIUM_KEY_SECRET` 에서 만든 AES-GCM 키로 잠겨 저장돼요(`src/hosted.js`, AAD `hosted:<id>:apikey:v<버전>`). 이 값을 그냥 바꾸면 저장된 키를 모두 못 풀어요. 아래 순서로 바꿔요. 값은 화면·로그·문서에 쓰지 않고 파일을 stdin 으로 넣어요.

1. 새 값 만들기(32바이트 이상 난수)를 저장소 밖 운영자 금고(권한 600 파일)에 둔다.
2. `npx wrangler secret put ATRIUM_KEY_SECRET_NEXT --name atrium < <새 값 파일>`
   - 이때부터 새로 저장하는 키는 새 값으로 잠기고, 읽을 때는 지금 값 → 새 값 순으로 시도해요. 쓰일 때마다 새 값으로 다시 잠겨요(느긋한 교체).
3. 한 번에 모두 바꾸기: `curl -X POST -H "Authorization: Bearer $(cat <관리 토큰 파일>)" https://<내 Worker 주소>/api/admin/rekey`
   - 응답 `{users, rekeyed, alreadyNew, failed, hooks: {resealed, failed}}` 합계. `failed` 가 0 이어야 해요. 웹훅 비밀값(`enc1:`)과 옛 평문 웹훅 비밀도 이때 새 키로 잠겨요.
4. `npx wrangler secret put ATRIUM_KEY_SECRET --name atrium < <새 값 파일>` 로 바꾼 뒤 `npx wrangler secret delete ATRIUM_KEY_SECRET_NEXT --name atrium`.
5. 옛 값 파일은 금고에서 지운다. 관리 토큰(`ATRIUM_ADMIN_TOKEN`)을 이번에만 넣었다면 지운다.

시험: `test/parity-hosted.test.mjs` "키 교체" 두 항목(NEXT 로 rekey → 새 값만으로 연결 시험 성공).

아직 이 절차를 따르지 않는 것: 1단계 API 키 에이전트(`src/phase1`, KV)·노션/구글 연동 토큰 — 교체하면 사용자가 다시 넣어야 해요(남은 일).
