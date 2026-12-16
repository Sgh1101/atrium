// 기존 허브 기능 이어받기 — 화면 영역: integrations (이 파일은 이 영역 세션만 고친다)
// 설정 → 연결(#45): 구글 캘린더(#29) · 노션 가계부(#32) · 한국 공휴일(#30) · 일정 종류 규칙(#28) · 에이전트 연결 링크
// 서버 값은 모두 A.esc 를 거친다. 비밀값(iCal 주소·서비스 계정 키·노션 토큰)은 보내기만 하고 다시 보여 주지 않는다(서버도 힌트만 돌려줌).
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS, ago, fullTime } = A;
  const $ = (s, root = A.main) => root.querySelector(s);
  const when = (t) => t ? `${esc(ago(t))} (${esc(fullTime(t))})` : "아직 안 함";
  const okBadge = (ok, on = true) => !on ? `<span class="badge">꺼짐</span>` : ok === false ? `<span class="badge warn">문제 있음</span>` : `<span class="badge ok">켜짐</span>`;
  const n = (v) => v == null ? "-" : esc(String(v));
  const confirmBox = (title, text, label = "확인", cls = "primary") =>
    ask({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: "취소", value: "cancel" }, { label, value: "ok", cls }] }).then(v => v === "ok");
  const syncLine = (s) => !s ? "" : s.ok === false ? `가져오기 실패: ${s.error || ""}` : `가져옴: 새 ${s.added ?? 0} · 바뀜 ${s.updated ?? 0}${s.removed != null ? ` · 지움 ${s.removed}` : ""}${s.dup != null ? ` · 같은 일정 ${s.dup}` : ""}${s.skipped != null ? ` · 건너뜀 ${s.skipped}` : ""}`;

  A.addSetting("#/settings/connections", "plug", "연결", "구글 캘린더 · 노션 가계부 · 한국 공휴일 · 일정 종류 · 에이전트 연결 링크");

  // ---------- 화면 ----------
  const gcalCard = (g, keyReady) => `<section class="card" aria-labelledby="ic-g"><h2 id="ic-g">${icon("cal")}구글 캘린더 ${g.connected ? okBadge(g.ok) : `<span class="badge">연결 안 함</span>`}</h2>
    ${g.connected ? `<p>${esc(g.mode === "api" ? "서비스 계정" : "비공개 iCal 주소")} · ${esc(g.hint || "")}${g.calId ? ` · 캘린더 ${esc(g.calId)}` : ""}</p>
      <p class="fine">${g.write ? "가져오기 + 쓰기: 내가 넣고·고치고·지운 Atrium 일정을 구글에도 똑같이 해요." : "읽기만 해요."}${g.pushError ? ` <b>구글에 쓰기 실패: ${esc(g.pushError)}</b>` : ""} 15분마다(일정 화면을 열 때) 가져와요. 마지막: ${when(g.lastSync)}${g.ok === false ? ` · 실패: ${esc(g.error || "")}` : g.lastSync ? ` · 일정 ${n(g.count)}개 (새 ${n(g.added)} · 바뀜 ${n(g.updated)} · 지움 ${n(g.removed)} · 이미 있던 같은 일정 ${n(g.duplicates)})` : ""}</p>
      <div class="row"><span class="grow"></span><button type="button" class="btn sm" data-act="intgGcalOff">연결 끊기</button><button type="button" class="btn sm primary" data-act="intgSync" data-k="gcal">지금 가져오기</button></div>`
    : `<p class="fine">구글 캘린더 일정을 Atrium 일정으로 가져와요(읽기만, 구글 쪽은 바꾸지 않아요). 비공개 iCal 주소 또는 서비스 계정 키 중 하나를 넣어요. 넣은 값은 암호화해 저장하고 다시 보여 주지 않아요.</p>
      <div class="row"><span class="grow"></span><button type="button" class="btn sm primary" data-act="intgGcalOn"${keyReady ? "" : " disabled"}>연결하기</button></div>`}
  </section>`;
  const notionCard = (x, keyReady) => `<section class="card" aria-labelledby="ic-n"><h2 id="ic-n">${icon("won")}노션 가계부 ${x.connected ? okBadge(x.ok) : `<span class="badge">연결 안 함</span>`}</h2>
    ${x.connected ? `<p>데이터베이스 "${esc(x.dbTitle || "")}" · 토큰 끝 ${esc(x.tokenLast4 || "····")}</p>
      <p class="fine">${x.write ? "가져오기 + 쓰기: Atrium 에서 확정한 장부 줄을 노션에 추가해요(노션 글을 고치거나 지우지는 않아요)." : "읽어서 장부에 추가만 해요(노션 글은 고치거나 지우지 않아요)."}${x.pushError ? ` <b>노션에 쓰기 실패: ${esc(x.pushError)}</b>` : ""} 칸: ${esc(Object.entries(x.columns || {}).map(([k, v]) => `${k}=${v}`).join(" · "))}</p>
      <p class="fine">마지막: ${when(x.lastSync)}${x.ok === false ? ` · 실패: ${esc(x.error || "")}` : x.lastSync ? ` · ${n(x.count)}줄 (새 ${n(x.added)} · 바뀜 ${n(x.updated)} · 건너뜀 ${n(x.skipped)})` : ""}</p>
      ${x.balances ? `<h3 class="fine">노션 계좌 잔액 · "${esc(x.balances.dbTitle)}" (읽기)</h3>${x.balances.items.length ? `<ul class="list">${x.balances.items.map(b => `<li><span class="grow">${esc(b.name)}</span><span class="amount">${esc(b.amount.toLocaleString("ko-KR"))}원</span></li>`).join("")}</ul><p class="fine">합계 ${esc(x.balances.total.toLocaleString("ko-KR"))}원${x.balances.at ? ` · 기준 ${when(x.balances.at)}` : ""}</p>` : `<p class="fine">잔액 줄이 없어요</p>`}` : ""}${x.balError ? `<p class="fine">잔액 읽기 실패: ${esc(x.balError)}</p>` : ""}
      <div class="row"><span class="grow"></span><button type="button" class="btn sm" data-act="intgNotionOff">연결 끊기</button><button type="button" class="btn sm primary" data-act="intgSync" data-k="notion">지금 가져오기</button></div>`
    : `<p class="fine">노션의 가계부 데이터베이스(날짜·금액·내용 칸)를 장부로 가져와요. 노션 내부 통합 토큰을 넣어요. 토큰은 암호화해 저장하고 끝 4자리만 보여 줘요.</p>
      <div class="row"><span class="grow"></span><button type="button" class="btn sm primary" data-act="intgNotionOn"${keyReady ? "" : " disabled"}>연결하기</button></div>`}
  </section>`;
  const holidayCard = (h, list) => `<section class="card" aria-labelledby="ic-h"><h2 id="ic-h">${icon("sun")}한국 공휴일 ${okBadge(h.ok, h.on)}</h2>
    <div class="row"><label for="ic-hon" class="grow">일정에 공휴일 보이기 (공개 달력을 하루 한 번 받아요)</label><input id="ic-hon" type="checkbox" class="switch" data-act="intgHoliday"${h.on ? " checked" : ""}></div>
    ${h.on ? `<p class="fine">마지막: ${when(h.lastSync)}${h.ok === false ? ` · 실패: ${esc(h.error || "")}` : h.count != null ? ` · ${n(h.count)}일` : ""}</p>
      ${list.length ? `<ul class="list">${list.map(d => `<li><span class="grow">${esc(d.name)}</span><span class="sub">${esc(d.day)}</span></li>`).join("")}</ul>` : `<p class="fine">앞으로 두 달 안에 공휴일이 없어요.</p>`}
      <div class="row"><span class="grow"></span><button type="button" class="btn sm" data-act="intgSync" data-k="holidays">다시 받기</button></div>` : ""}
  </section>`;
  const catCard = (rules, cats) => `<section class="card" aria-labelledby="ic-c"><h2 id="ic-c">${icon("list")}일정 종류 규칙</h2>
    <p class="fine">같은 이름의 일정은 늘 이 종류(달력 색)로 보여요. 정하지 않은 일정은 이름으로 짐작해요.</p>
    ${rules.length ? `<ul class="list">${rules.map(r => `<li class="row"><span class="grow"><b>${esc(r.title)}</b><div class="sub">${esc(r.categoryName)}${r.who !== "owner" ? " · 에이전트가 정함" : ""}</div></span><button type="button" class="btn sm" data-act="intgCatOff" data-title="${esc(r.title)}">지우기</button></li>`).join("")}</ul>` : ""}
    <form id="ic-cat" class="row"><input name="title" type="text" maxlength="100" required placeholder="일정 이름 (예: 필라테스)" aria-label="일정 이름" class="grow">
      <select name="category" aria-label="종류">${Object.entries(cats || {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("")}</select>
      <button class="btn sm primary">정하기</button></form>
  </section>`;
  const agentCard = () => `<section class="card" aria-labelledby="ic-a"><h2 id="ic-a">${icon("bot")}에이전트 연결 링크</h2>
    <p class="fine">연결 코드를 만들면 안내문이 나와요. 안내문을 에이전트에게 보내면 에이전트가 15분 안에 스스로 연결해요. 연결된 에이전트의 권한은 모두 꺼진 채로 시작해요.</p>
    <div class="row"><a class="btn sm" href="#/agents">에이전트 목록</a><span class="grow"></span><button type="button" class="btn sm primary" data-act="intgAgentLink">${icon("link")}연결 코드 만들기</button></div>
  </section>`;

  A.addRoute(/^\/settings\/connections$/, async () => {
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const to = new Date(Date.now() + 9 * 3600000 + 60 * 86400000).toISOString().slice(0, 10);
    const [st, cr, hol] = await Promise.all([api("/api/intg"), api("/api/events/category"), api(`/api/holidays?from=${today}&to=${to}`).catch(() => ({ holidays: [] }))]);
    A.main.innerHTML = `${st.keyReady ? "" : `<p class="note warn">${icon("lock")}<span>서버에 암호화 키가 없어서 구글 캘린더·노션은 지금 연결할 수 없어요. 공휴일과 일정 종류는 쓸 수 있어요.</span></p>`}
      <div class="grid">${gcalCard(st.gcal, st.keyReady)}${notionCard(st.notion, st.keyReady)}${holidayCard(st.holidays, (hol.holidays || []).slice(0, 6))}${catCard(cr.rules || [], cr.cats)}${agentCard()}</div>`;
    $("#ic-cat").onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try { const r = await api("/api/events/category", { method: "POST", body: { title: f.title.value, category: f.category.value } }); toast(`"${r.title}" → ${r.categoryName} · 일정 ${r.updated}개 바뀜`); A.route(); }
      catch (err) { toast(err.message, { bad: true }); }
    };
  }, "연결", "settings", "#/settings");

  // ---------- 동작 ----------
  ACTS.intgHoliday = async (el) => {
    try { await api("/api/holidays", { method: "PUT", body: { on: el.checked } }); toast(el.checked ? "공휴일을 켰어요" : "공휴일을 껐어요"); }
    finally { A.route(); }
  };
  ACTS.intgSync = async (el) => {
    const k = el.dataset.k; el.disabled = true;
    try {
      const path = k === "holidays" ? "/api/holidays/sync" : `/api/intg/${k}/sync`;
      const r = await api(path, { method: "POST" });
      toast(k === "holidays" ? (r.ok === false ? `받기 실패: ${r.error || ""}` : `공휴일 ${r.count ?? 0}일 받았어요`) : syncLine(r.sync), { bad: r.sync?.ok === false || r.ok === false });
    } finally { A.route(); }
  };
  ACTS.intgCatOff = async (el) => {
    const r = await api("/api/events/category", { method: "POST", body: { title: el.dataset.title, category: "auto" } });
    toast(`"${r.title}" 규칙을 지웠어요 · 일정 ${r.updated}개 바뀜`); A.route();
  };
  ACTS.intgGcalOn = async () => {
    const r = await ask({
      title: "구글 캘린더 연결",
      body: `<p class="fine">둘 중 하나만 넣어요. 읽기만 하고, 넣은 값은 다시 보여 주지 않아요.</p>
        <label for="ig-url">비공개 iCal 주소</label><input id="ig-url" name="url" type="url" autocomplete="off" placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics">
        <p class="fine">구글 캘린더 → 설정 → 내 캘린더 → 캘린더 통합 → "iCal 형식의 비공개 주소"</p>
        <label for="ig-key">또는 서비스 계정 키 (JSON 파일 내용 전체)</label><textarea id="ig-key" name="key" class="mono" rows="4" autocomplete="off" placeholder='{"type": "service_account", …}'></textarea>
        <label for="ig-cal">캘린더 ID (서비스 계정일 때)</label><input id="ig-cal" name="calId" type="text" autocomplete="off" placeholder="지메일 주소">
        <label><input type="checkbox" id="ig-write" name="write"> 서비스 계정일 때: Atrium 일정도 구글에 넣기(쓰기)</label>
        <p class="fine">서비스 계정이면 캘린더 설정 → 특정 사용자와 공유 → 서비스 계정 이메일을 "모든 일정 세부정보 보기"로 추가해 주세요. 쓰기를 켜면 권한은 "일정 변경"이어야 해요. 쓰기를 켜도 구글에서 가져온 일정은 다시 쓰지 않아요.</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "연결", value: "ok", cls: "primary" }],
      onSubmit: (f) => {
        const url = f.url.value.trim(), key = f.key.value.trim();
        if (!url && !key) throw new Error("iCal 주소나 서비스 계정 키를 넣어 주세요");
        const body = key ? { mode: "api", key, calId: f.calId.value.trim(), write: !!f.write?.checked } : { mode: "ics", url };
        return api("/api/intg/gcal", { method: "POST", body });
      },
    });
    if (!r) return;
    toast(`구글 캘린더를 연결했어요 · ${syncLine(r.sync)}`, { bad: r.sync?.ok === false }); A.route();
  };
  ACTS.intgGcalOff = async () => {
    const v = await ask({ title: "구글 캘린더 연결 끊기", body: `<p>저장한 주소·키를 지워요. 가져온 일정은 어떻게 할까요?</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "일정도 지우기", value: "remove", cls: "danger" }, { label: "일정은 남기기", value: "keep", cls: "primary" }] });
    if (!v) return;
    const r = await api(`/api/intg/gcal${v === "remove" ? "?events=remove" : ""}`, { method: "DELETE" });
    toast(`연결을 끊었어요${v === "remove" ? ` · 일정 ${r.removed}개 지움` : ""}`); A.route();
  };
  ACTS.intgNotionOn = async () => {
    const r = await ask({
      title: "노션 가계부 연결",
      body: `<p class="fine">노션 → 설정 → 연결 → 통합 개발 → 새 내부 통합을 만들고(읽기 권한만), 가계부 데이터베이스 오른쪽 위 ⋯ → 연결 에서 그 통합을 추가한 뒤 토큰을 붙여 넣어요.</p>
        <label for="in-tok">내부 통합 토큰</label><input id="in-tok" name="token" type="password" autocomplete="off" required placeholder="ntn_…">
        <label for="in-db">데이터베이스 이름 또는 주소 (비우면 "가계부")</label><input id="in-db" name="db" type="text" autocomplete="off" placeholder="가계부">
        <label><input type="checkbox" id="in-write" name="write"> Atrium 에서 확정한 장부 줄을 노션에도 추가(쓰기 · 통합에 "콘텐츠 삽입" 권한 필요)</label>
        <p class="fine">이름에 "잔액"이 들어간 데이터베이스(계좌·현재 잔액 칸)를 같은 통합에 연결해 두면 계좌 잔액도 읽어 와요.</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "연결", value: "ok", cls: "primary" }],
      onSubmit: (f) => {
        const token = f.token.value.trim(), db = f.db.value.trim();
        if (!token) throw new Error("토큰을 넣어 주세요");
        const isId = /[0-9a-f]{32}/i.test(db.replace(/-/g, ""));
        return api("/api/intg/notion", { method: "POST", body: { token, write: !!f.write?.checked, ...(isId ? { db } : db ? { dbName: db } : {}) } });
      },
    });
    if (!r) return;
    toast(`노션 가계부를 연결했어요 · ${syncLine(r.sync)}`, { bad: r.sync?.ok === false }); A.route();
  };
  ACTS.intgNotionOff = async () => {
    if (!await confirmBox("노션 연결 끊기", "저장한 토큰을 지워요. 이미 가져온 장부는 남아요.", "끊기", "danger")) return;
    await api("/api/intg/notion", { method: "DELETE" }); toast("노션 연결을 끊었어요"); A.route();
  };
  ACTS.intgAgentLink = async () => {
    const r = await ask({
      title: "에이전트 연결 코드",
      body: `<label for="ia-name">에이전트 이름</label><input id="ia-name" name="name" type="text" maxlength="30" autocomplete="off" required placeholder="예: Cue">`,
      actions: [{ label: "취소", value: "cancel" }, { label: "연결 코드 만들기", value: "ok", cls: "primary" }],
      onSubmit: (f) => { const name = f.name.value.trim(); if (!name) throw new Error("이름을 적어 주세요"); return api("/api/agents/connect", { method: "POST", body: { name } }); },
    });
    if (!r) return;
    await ask({
      title: `${r.agent.name} 연결`,
      body: `<p>아래 안내문을 ${esc(r.agent.name)}에게 그대로 보내 주세요. 코드는 15분 안에 한 번만 쓸 수 있어요.</p>
        <div class="code" aria-label="연결 코드">${esc(r.code)}</div>
        <label for="ia-text">안내문</label><textarea id="ia-text" class="mono" rows="8" readonly>${esc(r.instructions)}</textarea>`,
      actions: [{ label: "안내문 복사", value: "copy", cls: "primary" }, { label: "닫기", value: "cancel" }],
      onSubmit: async (f) => {
        const t = f.querySelector("#ia-text");
        try { await navigator.clipboard.writeText(t.value); toast("안내문을 복사했어요"); }
        catch { t.select(); toast("길게 눌러 복사해 주세요"); }
        return false;
      },
    });
    A.route();
  };
}
