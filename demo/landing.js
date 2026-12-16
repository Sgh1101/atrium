// 소개 페이지: "이 화면 열기" → 넓은 화면은 옆 휴대폰(iframe)을 그 화면으로, 좁은 화면은 앱을 새 화면으로 연다.
const frame = document.getElementById("appframe");
const wide = () => getComputedStyle(document.getElementById("device")).display !== "none";
for (const b of document.querySelectorAll("[data-go]")) {
  b.addEventListener("click", () => {
    const go = b.dataset.go;
    if (!wide()) { location.href = "/app.html" + go; return; }
    frame.contentWindow.postMessage({ goto: go }, location.origin);
    const phone = frame.closest(".phone"); phone.classList.remove("flash"); void phone.offsetWidth; phone.classList.add("flash");
    phone.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}
document.getElementById("resetbtn").addEventListener("click", () => {
  if (!confirm("데모 데이터를 처음 상태로 돌릴까요?")) return;
  try { localStorage.removeItem("atrium-demo-v1"); } catch {}
  frame.src = "/app.html";
});
// 좁은 화면에서는 휴대폰 틀 대신 전체 화면 링크만 쓴다(iframe 은 숨겨져 있어도 불러오지 않게)
if (!wide()) frame.removeAttribute("src");
