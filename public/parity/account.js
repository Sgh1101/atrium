// 기존 허브 기능 이어받기 — 화면 영역: account (이 파일은 이 영역 세션만 고친다)
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
// 더보기 → 금고 링크 · 워치·기기 코드 / 설정 → 알림 받기
export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS, ago, fullTime, emptyBox } = A;
  const main = () => A.main;
  const cancel = { label: "취소", value: "cancel" };

  // ---------- 금고 링크 (#33) ----------
  A.addMore("#/vault-links", "link", "금고 링크", "구독·인증서·도메인 같은 링크와 만료일. 7일 안에 끝나는 건 따로 보여요");
  A.addRoute(/^\/vault-links$/, viewLinks, "금고 링크");
  let links = [];
  const leftBadge = (l) => l.expired ? `<span class="badge danger">만료됨</span>` : l.expiring ? `<span class="badge warn">${l.daysLeft === 0 ? "오늘 만료" : `${l.daysLeft}일 남음`}</span>` : "";
  async function viewLinks() {
    const d = await api("/api/vault/links"); links = d.links;
    main().innerHTML = `
      ${d.soon || d.expired ? `<p class="note warn">${icon("bell")}<span>${d.soon ? `7일 안에 만료 <b>${d.soon}개</b>` : ""}${d.soon && d.expired ? " · " : ""}${d.expired ? `이미 만료 <b>${d.expired}개</b>` : ""}</span></p>` : ""}
      <section class="card" aria-labelledby="h-vl"><h2 id="h-vl">${icon("link")}금고 링크</h2>
        ${links.length ? `<ul class="list">${links.map(l => `<li><span class="grow"><b>${esc(l.title)}</b> ${leftBadge(l)}
            <div class="sub">${l.expiresOn ? `만료 ${esc(l.expiresOn)}` : "만료일 없음"}${l.note ? ` · ${esc(l.note)}` : ""}</div>
            ${l.url ? `<div class="sub"><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.url)}</a></div>` : ""}</span>
            <button type="button" class="btn sm" data-act="acctEditLink" data-id="${l.id}">고치기</button></li>`).join("")}</ul>`
          : emptyBox("아직 없어요", "링크와 만료일을 적어 두면 7일 전부터 알려 줘요")}
        <div class="row"><button type="button" class="btn sm primary" data-act="acctEditLink">${icon("plus")}링크 추가</button></div>
        <p class="fine">비밀번호·키 같은 비밀값은 적지 마세요(서버가 막아요). "어디에 있는지"만 적어요. 개인정보 보기 권한이 있는 에이전트만 이 목록을 볼 수 있어요.</p>
      </section>`;
  }
  ACTS.acctEditLink = async (el) => {
    const l = links.find(x => String(x.id) === el.dataset.id) || null;
    const r = await ask({ title: l ? "금고 링크 고치기" : "금고 링크 추가",
      body: `<label for="vl-t">이름</label><input id="vl-t" name="t" type="text" maxlength="60" required value="${esc(l?.title || "")}">
        <label for="vl-u">주소 (선택)</label><input id="vl-u" name="u" type="url" maxlength="500" placeholder="https://" value="${esc(l?.url || "")}">
        <label for="vl-e">만료일 (선택)</label><input id="vl-e" name="e" type="date" value="${esc(l?.expiresOn || "")}">
        <label for="vl-n">메모 (선택)</label><textarea id="vl-n" name="n" maxlength="300" rows="3">${esc(l?.note || "")}</textarea>`,
      actions: [cancel, ...(l ? [{ label: "지우기", value: "del", cls: "danger" }] : []), { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: (f, v) => {
        if (v === "del") return api(`/api/vault/links/${l.id}`, { method: "DELETE" }).then(() => "del");
        const body = { title: f.t.value, url: f.u.value, expiresOn: f.e.value || null, note: f.n.value };
        return l ? api(`/api/vault/links/${l.id}`, { method: "PUT", body }) : api("/api/vault/links", { method: "POST", body });
      } });
    if (r) { toast(r === "del" ? "지웠어요" : "저장했어요"); A.route(); }
  };

  // ---------- 워치·기기 코드 (#35 #36) ----------
  A.addMore("#/devices", "key", "워치·기기 코드", "시계 같은 기기가 로그인 없이 알림·대화를 보게 하는 코드");
  A.addRoute(/^\/devices$/, viewDevices, "워치·기기 코드");
  async function viewDevices() {
    const d = await api("/api/device-codes");
    const live = d.devices.filter(x => x.active), old = d.devices.filter(x => !x.active);
    const row = (x) => `<li><span class="grow"><b>${esc(x.name)}</b> ${x.active ? `<span class="badge ok">쓰는 중</span>` : `<span class="badge">끊음</span>`}
      <div class="sub">만듦 ${fullTime(x.createdAt)} · 마지막 사용 ${x.lastAt ? ago(x.lastAt) : "없음"}${x.revokedAt ? ` · 끊음 ${fullTime(x.revokedAt)}` : ""}</div></span>
      ${x.active ? `<button type="button" class="btn sm danger" data-act="acctRevokeDevice" data-id="${esc(x.id)}" data-name="${esc(x.name)}">끊기</button>` : ""}</li>`;
    main().innerHTML = `
      <section class="card" aria-labelledby="h-dv"><h2 id="h-dv">${icon("key")}기기 코드</h2>
        ${live.length ? `<ul class="list">${live.map(row).join("")}</ul>` : emptyBox("연결한 기기가 없어요", "시계 앱에 기기 코드를 넣으면 안 읽은 수·다음 일정·새 알림을 보고 일반 채널에 짧게 답할 수 있어요")}
        <div class="row"><button type="button" class="btn sm primary" data-act="acctNewDevice">${icon("plus")}기기 코드 만들기</button></div>
        <p class="fine">기기 코드는 워치 API(/api/watch)만 쓸 수 있어요. 설정·데이터 바꾸기·에이전트 관리는 안 돼요. 잃어버렸으면 바로 끊어 주세요.</p>
      </section>
      ${old.length ? `<section class="card" aria-labelledby="h-dvo"><h2 id="h-dvo">끊은 기기</h2><ul class="list">${old.slice(0, 20).map(row).join("")}</ul></section>` : ""}
      <section class="card" aria-labelledby="h-wa"><h2 id="h-wa">워치 API</h2>
        <p class="fine">요청마다 <code>Authorization: Bearer &lt;기기 코드&gt;</code> 또는 <code>X-Device-Code</code> 헤더를 붙여요.</p>
        <ul class="list">
          <li><span class="grow"><code>GET /api/watch</code><div class="sub">안 읽은 수 · 다음 일정 · 최근 알림</div></span></li>
          <li><span class="grow"><code>GET /api/watch/alerts?since=&lt;id&gt;</code><div class="sub">그 뒤로 온 새 글(since 없으면 지금 위치만)</div></span></li>
          <li><span class="grow"><code>GET /api/watch/chat?channel=general</code><div class="sub">채널 최근 글</div></span></li>
          <li><span class="grow"><code>POST /api/watch/send {"text": "…"}</code><div class="sub">주인 이름으로 일반 채널에 보내기</div></span></li>
        </ul></section>`;
  }
  ACTS.acctNewDevice = async () => {
    const r = await ask({ title: "기기 코드 만들기", body: `<label for="dv-n">기기 이름</label><input id="dv-n" name="n" type="text" maxlength="30" required placeholder="예: 시계">`,
      actions: [cancel, { label: "만들기", value: "ok", cls: "primary" }], onSubmit: (f) => api("/api/device-codes", { method: "POST", body: { name: f.n.value } }) });
    if (!r?.code) return;
    await ask({ title: `${r.device.name} 기기 코드`, body: `<p class="note warn">${icon("lock")}<span>이 코드는 지금 한 번만 보여요. 기기에 넣은 뒤 닫아 주세요. 다른 사람에게 보내지 마세요.</span></p>
      <label for="dv-c">기기 코드</label><textarea id="dv-c" class="mono" rows="3" readonly>${esc(r.code)}</textarea>
      <div class="row"><button type="button" class="btn sm" data-act="acctCopy" data-target="dv-c">복사</button></div>`, actions: [{ label: "닫았어요", value: "ok", cls: "primary" }] });
    A.route();
  };
  ACTS.acctCopy = async (el) => {
    const t = document.getElementById(el.dataset.target); if (!t) return;
    try { await navigator.clipboard.writeText(t.value); toast("복사했어요"); } catch { t.select(); toast("선택했어요. 길게 눌러 복사해 주세요"); }
  };
  ACTS.acctRevokeDevice = async (el) => {
    const ok = await ask({ title: "기기 코드 끊기", body: `<p>${esc(el.dataset.name)} 기기는 더 이상 들어오지 못해요.</p>`, actions: [cancel, { label: "끊기", value: "ok", cls: "danger solid" }] });
    if (!ok) return;
    await api(`/api/device-codes/${encodeURIComponent(el.dataset.id)}`, { method: "DELETE" }); toast("끊었어요"); A.route();
  };

  // ---------- 알림 받기 (#34) ----------
  A.addSetting("#/settings/push", "bell", "알림 받기", "앱을 닫아도 에이전트의 새 글을 이 기기로 받아요");
  A.addRoute(/^\/settings\/push$/, viewPush, "알림 받기", "settings", "#/settings");
  const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const toKey = (b64) => { const s = b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - b64.length % 4) % 4); return Uint8Array.from(atob(s), c => c.charCodeAt(0)); };
  async function currentSub() {
    if (!supported()) return null;
    const reg = await navigator.serviceWorker.getRegistration("/parity/");
    return reg ? reg.pushManager.getSubscription() : null;
  }
  let pushInfo = null;
  async function viewPush() {
    const sub = await currentSub().catch(() => null);
    const d = pushInfo = await api("/api/push" + (sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ""));
    const on = !!(sub && d.current), prefs = d.current?.prefs || { channels: d.channels.map(c => c.key), preview: true };
    const perm = supported() ? Notification.permission : "unsupported";
    main().innerHTML = `
      <section class="card" aria-labelledby="h-pu"><h2 id="h-pu">${icon("bell")}이 기기</h2>
        ${!supported() ? `<p class="note warn">이 브라우저는 닫아도 오는 알림을 지원하지 않아요. 아이폰은 홈 화면에 추가한 뒤 열어 주세요.</p>`
          : perm === "denied" ? `<p class="note warn">알림이 막혀 있어요. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.</p>`
          : `<p class="fine">${on ? `<span class="badge ok">받는 중</span> 앱을 닫아도 새 글이 오면 알려 줘요.` : "아직 이 기기로 받지 않아요."}</p>`}
        <div class="row">${supported() && perm !== "denied" ? (on ? `<button type="button" class="btn sm" data-act="acctPushTest">시험 알림 보내기</button><button type="button" class="btn sm danger" data-act="acctPushOff">이 기기 끄기</button>`
          : `<button type="button" class="btn sm primary" data-act="acctPushOn">이 기기에서 알림 받기</button>`) : ""}</div>
      </section>
      ${on ? `<section class="card" aria-labelledby="h-pp"><h2 id="h-pp">받을 채널</h2>
        <ul class="list">${d.channels.map(c => `<li><span class="grow">${esc(c.name)}</span><input type="checkbox" class="switch" data-pushch="${esc(c.key)}" ${prefs.channels.includes(c.key) ? "checked" : ""} aria-label="${esc(c.name)} 채널 알림"></li>`).join("")}
          <li><span class="grow">글 내용 미리 보기<div class="sub">끄면 "새 글이 왔어요"만 보여요</div></span><input type="checkbox" class="switch" data-pushpreview="1" ${prefs.preview ? "checked" : ""} aria-label="글 내용 미리 보기"></li></ul>
        <div class="row"><button type="button" class="btn sm primary" data-act="acctPushSave">저장</button></div></section>` : ""}
      <section class="card" aria-labelledby="h-pa"><h2 id="h-pa">알림 받는 기기 ${d.devices}개</h2>
        ${d.subscriptions.length ? `<ul class="list">${d.subscriptions.map(s => `<li><span class="grow">${esc(s.host)}${d.current && s.id === d.current.id ? ` <span class="badge accent">이 기기</span>` : ""}<div class="sub">켬 ${fullTime(s.createdAt)}${s.lastAt ? ` · 마지막 보냄 ${ago(s.lastAt)} (${esc(s.lastStatus)})` : ""}</div></span></li>`).join("")}</ul>
          <div class="row"><button type="button" class="btn sm danger" data-act="acctPushOffAll">모든 기기 끄기</button></div>` : emptyBox("없어요")}
        <p class="fine">알림 내용은 기기만 풀 수 있게 암호화해서 브라우저 회사의 푸시 서버로 보내요. 내 글에는 알림이 오지 않아요.</p>
      </section>`;
  }
  const readPrefs = () => ({ channels: [...document.querySelectorAll("[data-pushch]")].filter(x => x.checked).map(x => x.dataset.pushch), preview: !!document.querySelector("[data-pushpreview]")?.checked });
  ACTS.acctPushOn = async () => {
    if ((await Notification.requestPermission()) !== "granted") { toast("알림 허용이 필요해요", { bad: true }); return A.route(); }
    const reg = await navigator.serviceWorker.register("/parity/sw.js", { scope: "/parity/" });
    await navigator.serviceWorker.ready.catch(() => {});
    const key = pushInfo?.key || (await api("/api/push")).key;
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== key) { await sub.unsubscribe(); sub = null; }
    sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) });
    await api("/api/push", { method: "POST", body: { subscription: sub.toJSON() } });
    toast("이 기기로 알림을 받아요"); A.route();
  };
  ACTS.acctPushSave = async () => {
    const sub = await currentSub(); if (!sub) return A.route();
    await api("/api/push", { method: "POST", body: { subscription: sub.toJSON(), prefs: readPrefs() } }); toast("저장했어요");
  };
  ACTS.acctPushTest = async () => {
    const sub = await currentSub();
    const r = await api("/api/push/test", { method: "POST", body: sub ? { endpoint: sub.endpoint } : {} });
    toast(r.delivered ? "보냈어요. 잠시 뒤 알림이 와요" : "보내지 못했어요. 이 기기를 끄고 다시 켜 주세요", { bad: !r.delivered });
  };
  ACTS.acctPushOff = async () => {
    const sub = await currentSub();
    if (sub) { await api("/api/push", { method: "DELETE", body: { endpoint: sub.endpoint } }); await sub.unsubscribe().catch(() => {}); }
    toast("이 기기 알림을 껐어요"); A.route();
  };
  ACTS.acctPushOffAll = async () => {
    const ok = await ask({ title: "모든 기기 끄기", body: "<p>알림을 받는 모든 기기에서 끊어요.</p>", actions: [cancel, { label: "모두 끄기", value: "ok", cls: "danger solid" }] });
    if (!ok) return;
    await api("/api/push", { method: "DELETE" }); const sub = await currentSub(); await sub?.unsubscribe().catch(() => {});
    toast("모두 껐어요"); A.route();
  };
}
