// 데모 화면 장치: 로그인 화면에 테스트 계정 상자, 위쪽에 '데모' 띠. 실제 앱 화면 코드는 건드리지 않고 덧붙이기만 한다.
import { DEMO_LOGIN, DEMO_PASSWORD } from "./server.js";

const card = document.querySelector("#lock .lockcard");
if (card) {
  const box = document.createElement("div");
  box.className = "demo-acct";
  box.innerHTML = `<b>웹 데모 테스트 계정</b><span>아이디 <code>${DEMO_LOGIN}</code> · 비밀번호 <code>${DEMO_PASSWORD}</code></span>
    <button type="button" class="btn primary wide" id="demo-login">테스트 계정으로 바로 들어가기</button>
    <small>실제 서버·AI 와 연결되지 않은 체험판이에요. 입력한 내용은 이 브라우저에만 저장돼요.</small>`;
  card.querySelector(".seg.wide")?.before(box);
  box.querySelector("#demo-login").onclick = () => {
    document.querySelector("#tab-login")?.click();
    document.querySelector("#li-login").value = DEMO_LOGIN;
    document.querySelector("#li-pw").value = DEMO_PASSWORD;
    document.querySelector("#loginform").requestSubmit();
  };
  // 패스키 버튼은 데모에서 쓰지 않음
  for (const el of document.querySelectorAll("#pklogin, #loginpane .or, #su-method, #su-pkhint")) el.hidden = true;
  const pwRadio = document.querySelector('#su-method [data-m="password"]'); pwRadio?.click();
  const pwBox = document.querySelector("#su-pwbox"); if (pwBox) pwBox.hidden = false;
}

const ribbon = document.createElement("div");
ribbon.className = "demo-ribbon";
ribbon.innerHTML = `<span>웹 데모 · 가짜 데이터 · AI 답은 예시</span><button type="button" id="demo-reset">처음 상태로</button>`;
document.body.prepend(ribbon);
ribbon.querySelector("#demo-reset").onclick = () => { if (confirm("데모 데이터를 처음 상태로 돌릴까요? (이 브라우저에만 저장된 체험 기록이 지워져요)")) window.atriumDemoReset(); };
if (window.self !== window.top) document.documentElement.classList.add("in-frame");

// 소개 페이지(부모 창)에서 "이 화면 열기"를 누르면 그 화면으로 이동
window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || typeof e.data?.goto !== "string") return;
  const go = () => { location.hash = e.data.goto; };
  if (document.querySelector("#app")?.hidden) { document.querySelector("#demo-login")?.click(); setTimeout(go, 700); } else go();
});
