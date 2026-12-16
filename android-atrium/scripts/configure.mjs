// capacitor.config.json 을 만든다. 아트리움 웹 주소는 ATRIUM_URL(https) 로 준다.
// 주소가 없으면 앱이 www/index.html(안내 화면)을 띄운다. 비밀값은 여기에 넣지 않는다.
import { writeFileSync } from "node:fs";

const raw = (process.env.ATRIUM_URL || "").trim();
const config = {
  appId: "xyz.atrium.app",
  appName: "아트리움",
  webDir: "www",
  backgroundColor: "#f5f5f9", // public/style.css 의 --bg (밝게)
  android: { allowMixedContent: false, adjustMarginsForEdgeToEdge: "auto" }, // targetSdk 35+ 에서 안드로이드 15+ 가 화면 끝까지 그리게 강제 → 상태 표시줄·내비게이션 바만큼 여백
};
if (raw) {
  let u;
  try { u = new URL(raw); } catch { console.error("ATRIUM_URL 형식이 틀렸어요"); process.exit(1); }
  if (u.protocol !== "https:") { console.error("ATRIUM_URL 은 https 만 돼요"); process.exit(1); }
  config.server = { url: u.toString().replace(/\/$/, ""), cleartext: false };
  console.log("웹 주소:", config.server.url);
} else {
  console.log("ATRIUM_URL 이 없어 안내 화면으로 만들어요.");
}
writeFileSync(new URL("../capacitor.config.json", import.meta.url), JSON.stringify(config, null, 2) + "\n");
