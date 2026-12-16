// 설정 → 구글 계정: 로그인한 사람이 구글 계정을 연결·해제한다 (서버: src/auth-google.js)
// 서버에 GOOGLE_CLIENT_ID·SECRET 이 없으면 "꺼져 있어요" 만 보이고 버튼이 없다.
const MSG = { linked: "구글 계정을 연결했어요", taken: "그 구글 계정은 다른 Atrium 계정에 연결돼 있어요", already: "이미 다른 구글 계정이 연결돼 있어요",
  cancel: "구글 연결을 취소했어요", token: "구글에서 확인을 받지 못했어요. 다시 해 주세요", expired: "시간이 지났어요. 다시 해 주세요", state: "요청이 맞지 않아요. 다시 해 주세요", code: "구글에서 확인을 받지 못했어요. 다시 해 주세요" };

export function setup(A) {
  A.addSetting("#/settings/google", "user", "구글 계정", "구글로 로그인 · 연결과 해제");
  A.addRoute(/^\/settings\/google$/, async (m, qs) => {
    const [s, acct] = await Promise.all([A.api("/api/auth/session"), A.api("/api/auth/account")]);
    const g = acct.user.google, why = qs.get("google");
    if (why && MSG[why]) { A.toast(MSG[why], { bad: why !== "linked" }); history.replaceState(null, "", "#/settings/google"); }
    const other = acct.user.hasPassword || acct.passkeys.length > 0;
    let body;
    if (g) body = `<ul class="list"><li><span class="grow"><b>${A.esc(g.email || "구글 계정")}</b><div class="sub">연결 ${A.fullTime(g.linkedAt)}</div></span><span class="badge ok">연결됨</span></li></ul>
      ${other ? `<button type="button" class="btn sm danger" data-act="googleUnlink">연결 해제</button>` : `<p class="fine">구글이 유일한 로그인 방법이라 해제할 수 없어요. 계정에서 패스키나 비밀번호를 먼저 만들어 주세요.</p>`}`;
    else if (!s.google) body = A.emptyBox("구글 로그인이 꺼져 있어요", "운영자가 구글 설정을 넣으면 켜져요");
    else body = `<p class="sub">연결하면 다음부터 "구글로 계속하기"로 로그인할 수 있어요. 구글에서는 이름·이메일만 받고, 구글 메일·드라이브 등에는 접근하지 않아요.</p>
      <button type="button" class="btn primary" data-act="googleLink">구글 계정 연결</button>`;
    A.main.innerHTML = `<section class="card" aria-labelledby="h-google"><h2 id="h-google">구글 계정</h2>${body}</section>
      <p class="fine">로그인 방법(패스키·비밀번호)은 <a href="#/settings/account">계정</a>에서 관리해요.</p>`;
  }, "구글 계정", "settings", "#/settings");

  A.ACTS.googleLink = async () => { const r = await A.api("/api/auth/google/link", { method: "POST" }); location.href = r.url; };
  A.ACTS.googleUnlink = async () => {
    const ok = await A.ask({ title: "구글 연결을 해제할까요?", body: "<p>해제하면 구글로 로그인할 수 없어요. 패스키나 비밀번호로는 계속 로그인할 수 있어요.</p>",
      actions: [{ label: "취소", value: "cancel" }, { label: "해제", value: "ok", cls: "danger" }] });
    if (ok !== "ok") return;
    await A.api("/api/auth/google/link", { method: "DELETE" });
    A.toast("구글 연결을 해제했어요"); A.route();
  };
}
