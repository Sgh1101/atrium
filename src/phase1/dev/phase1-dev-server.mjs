// 1단계 로컬 확인용 서버. 배포용이 아니다(저장은 메모리, 끄면 사라짐).
//   ATRIUM_DEV_OWNER_CODE=<확인용 코드 8자 이상> ATRIUM_KEY_SECRET=<16자 이상> npm run dev:phase1
// 주인 로그인은 실제 앱에서는 패스키(클로드2 코드)가 맡는다. 여기서는 X-Owner-Code 헤더로 대신한다.
import { AgentService, MemoryStore } from "../index.js";
import { startPhase1Server } from "./phase1-http.mjs";

const OWNER = process.env.ATRIUM_DEV_OWNER_CODE || "";
if (OWNER.length < 8) {
  console.error("ATRIUM_DEV_OWNER_CODE(8자 이상)를 환경변수로 주세요.");
  process.exit(1);
}
let keySecret = process.env.ATRIUM_KEY_SECRET || "";
if (keySecret.length < 16) {
  keySecret = crypto.randomUUID() + crypto.randomUUID();
  console.warn("ATRIUM_KEY_SECRET 이 없어 임시 값을 만들었어요(서버를 끄면 저장한 키도 못 씀).");
}
const port = Number(process.env.PORT || 8787);
const service = new AgentService({
  store: new MemoryStore(),
  env: { ATRIUM_KEY_SECRET: keySecret, AGENT_CODES: process.env.AGENT_CODES || "", PUBLIC_HUB_URL: `http://localhost:${port}` },
});
await service.importLegacy();
await startPhase1Server({ service, ownerCode: OWNER, port });
console.log(`http://localhost:${port}`);
