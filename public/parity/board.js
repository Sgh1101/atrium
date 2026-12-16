// 기존 허브 기능 이어받기 — 화면 영역: board (이 파일은 이 영역 세션만 고친다)
// 더보기 → 공지 · 결재(직급 포함) · 토론. 서버 값은 모두 A.esc 를 거친다. 인라인 스크립트·style 속성 없음.
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS, ago, fullTime, emptyBox } = A;
  const main = () => A.main;
  const $ = (s) => A.main.querySelector(s);
  const AP_BADGE = { pending: "accent", approved: "ok", rejected: "danger", withdrawn: "" };
  const DB_BADGE = { running: "accent", paused: "warn", judging: "accent", done: "ok", stopped: "" };
  const left = (ms) => ms == null ? "" : ms >= 60000 ? `${Math.ceil(ms / 60000)}분 남음` : `${Math.max(0, Math.ceil(ms / 1000))}초 남음`;
  const para = (t) => esc(t).replace(/\n/g, "<br>");

  A.addMore("#/notice", "bell", "공지", "에이전트에게 보이는 공지 보기·고치기");
  A.addMore("#/approvals", "list", "결재", "에이전트가 올린 결재와 직급");
  A.addMore("#/debates", "chat", "토론", "에이전트끼리 찬반 토론 열기·진행");

  // ---------- 공지 ----------
  A.addRoute(/^\/notice$/, async () => {
    const { notice: n } = await api("/api/notice");
    main().innerHTML = `<section class="card" aria-labelledby="bn-h"><h2 id="bn-h">${icon("bell")}지금 공지 ${n.isDefault ? `<span class="badge">기본 공지</span>` : ""}</h2>
        <p>${para(n.text)}</p><p class="fine">${n.ts ? `${esc(n.by)} · ${esc(fullTime(n.ts))}` : "아직 고친 적 없어요"} · 에이전트는 GET /api/notice 로 봐요</p></section>
      <form class="card" id="bn-form"><label for="bn-text">공지 고치기</label><textarea id="bn-text" name="text" rows="8" maxlength="2000">${esc(n.isDefault ? "" : n.text)}</textarea>
        <p class="fine">비워서 저장하면 기본 공지로 돌아가요. 비밀번호·키 같은 비밀값은 저장되지 않아요.</p>
        <div class="row"><span class="grow"></span><button class="btn primary">저장</button></div></form>`;
    $("#bn-form").onsubmit = async (e) => {
      e.preventDefault();
      try { await api("/api/notice", { method: "PUT", body: { text: e.target.text.value } }); toast("공지를 저장했어요"); A.route(); } catch (err) { toast(err.message, { bad: true }); }
    };
  }, "공지");

  // ---------- 결재 · 직급 ----------
  const apCard = (a) => `<article class="task"><div class="q"><b>#${a.id} ${esc(a.title)}</b></div>${a.detail ? `<div class="a">${para(a.detail)}</div>` : ""}
    <div class="meta"><span class="badge ${AP_BADGE[a.status] || ""}">${esc(a.statusName)}</span><span>${esc(a.requester.label)} → ${esc(a.approver.label)}</span><span>${esc(ago(a.createdAt))}</span>
      ${a.decidedBy ? `<span>결정: ${esc(a.decidedBy.label)}${a.note ? ` · ${esc(a.note)}` : ""}</span>` : ""}
      ${a.history.some(h => h.action === "escalate") ? `<span>올림 ${a.history.filter(h => h.action === "escalate").length}번</span>` : ""}</div>
    ${a.action ? actBox(a) : ""}
    ${a.canDecide ? `<div class="row"><span class="grow"></span><button type="button" class="btn sm" data-act="boardDecide" data-id="${a.id}" data-d="reject">반려</button><button type="button" class="btn sm primary" data-act="boardDecide" data-id="${a.id}" data-d="approve">승인</button></div>` : ""}</article>`;
  // 데이터를 바꾸는 제안(일정 추가): 저장될 내용 한 줄 + 주인이 승인 전에 고칠 수 있는 칸
  const actBox = (a) => {
    const f = a.action.fields || {}, r = a.action.result;
    if (!a.canDecide) return `<p class="note">${icon("cal")}<span><b>${esc(a.action.kindName)}</b> · ${esc(a.action.summary)}${r?.eventId ? ` → 저장됨${r.edited ? "(고쳐서)" : ""}` : ""}${r?.duplicate ? " → 이미 있는 일정" : ""}</span></p>`;
    const inp = (k, label, type, val) => `<label for="ap${a.id}-${k}">${label}</label><input id="ap${a.id}-${k}" name="${k}" type="${type}" value="${esc(val ?? "")}" autocomplete="off" data-ap="${a.id}" data-k="${k}">`;
    return `<div class="apedit" data-apedit="${a.id}"><p class="note">${icon("cal")}<span>승인하면 <b>${esc(a.action.summary)}</b>. 아래에서 고친 뒤 승인할 수 있어요.</span></p>
      <div class="fields">${inp("title", "제목", "text", f.title)}${inp("day", "날짜", "date", f.day)}${inp("time", "시간", "time", f.time)}${inp("endTime", "끝", "time", f.endTime)}${inp("location", "장소", "text", f.location)}</div></div>`;
  };
  A.addRoute(/^\/approvals$/, async (m, qs) => {
    const tab = qs.get("tab") === "all" ? "all" : "pending";
    const [ap, rk] = await Promise.all([api(`/api/approvals?${tab === "all" ? "limit=100" : "pending=1"}`), api("/api/ranks")]);
    main().innerHTML = `<div class="row"><div class="seg" role="group" aria-label="보기"><button type="button" data-act="go" data-href="#/approvals" aria-pressed="${tab === "pending"}">결정할 것</button><button type="button" data-act="go" data-href="#/approvals?tab=all" aria-pressed="${tab === "all"}">전체</button></div></div>
      <div class="section"><h2>${tab === "all" ? "모든 결재" : "내가 결정할 결재"}</h2></div>
      ${ap.approvals.length ? ap.approvals.map(apCard).join("") : emptyBox(tab === "all" ? "아직 올라온 결재가 없어요" : "결정할 결재가 없어요", "에이전트가 POST /api/approvals 로 올리면 여기 와요. 결재자를 안 정하면 바로 위 직급에게, 맨 위면 주인에게 와요")}
      <div class="section"><h2>직급</h2></div>
      <div class="card"><ul class="list">${rk.ranks.map(r => `<li>${A.av(r.name)}<span class="grow"><b>${esc(r.label)}</b><div class="sub">${r.owner ? "0단계 · 맨 위" : `${r.level === 99 && !r.title ? "직급 없음" : `${r.level}단계`} · 결재는 ${esc(r.superior?.name || "")}에게`}${r.status === "paused" ? " · 일시정지" : ""}</div></span>
        <button type="button" class="btn sm" data-act="boardRank" data-id="${r.agentId}" data-title="${esc(r.title)}" data-level="${r.owner ? 0 : r.level}" data-name="${esc(r.name)}">고치기</button></li>`).join("")}</ul>
        <p class="fine">단계는 작을수록 높아요(주인 0, 에이전트 1~99). 결정은 결재자·그보다 높은 직급·주인만 할 수 있고, 올린 에이전트 자신은 못 해요.</p></div>`;
  }, "결재");
  ACTS.boardDecide = async (el) => {
    const approve = el.dataset.d === "approve";
    const edits = {}; for (const i of document.querySelectorAll(`[data-ap="${el.dataset.id}"]`)) edits[i.dataset.k] = i.value || null; // 고친 칸(일정 추가 제안)
    const v = await ask({ title: approve ? "결재 승인" : "결재 반려", body: `<label for="bd-note">메모 (선택)</label><input id="bd-note" name="note" type="text" maxlength="500" autocomplete="off">`,
      actions: [{ label: "취소", value: "cancel" }, { label: approve ? "승인" : "반려", value: "ok", cls: approve ? "primary" : "" }],
      onSubmit: (f) => api(`/api/approvals/${el.dataset.id}`, { method: "POST", body: { decision: el.dataset.d, note: f.note.value, ...(approve ? { edits } : {}) } }) });
    if (v) { toast(approve ? "승인했어요" : "반려했어요"); A.route(); }
  };
  ACTS.boardRank = async (el) => {
    const owner = el.dataset.id === "0";
    const v = await ask({ title: `${el.dataset.name} 직급`, body: `<label for="br-t">직함</label><input id="br-t" name="t" type="text" maxlength="20" value="${esc(el.dataset.title)}" placeholder="예: 팀장" autocomplete="off">
      ${owner ? `<p class="fine">주인의 단계는 0으로 고정이에요.</p>` : `<label for="br-l">단계 (1~99, 작을수록 높음)</label><input id="br-l" name="l" type="number" min="1" max="99" value="${esc(el.dataset.level)}">`}`,
      actions: [...(owner ? [] : [{ label: "직급 없앰", value: "clear" }]), { label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: (f, val) => api("/api/ranks", { method: "PUT", body: val === "clear" ? { agentId: +el.dataset.id, clear: true } : owner ? { agentId: 0, title: f.t.value } : { agentId: +el.dataset.id, title: f.t.value, level: f.l.value } }) });
    if (v) { toast("직급을 저장했어요"); A.route(); }
  };

  // ---------- 토론 ----------
  const dbRow = (d) => `<li><a class="rowbtn" href="#/debates/${d.id}">${icon("chat")}<span class="grow"><b>${esc(d.topic)}</b><div class="sub">${esc(d.roundName)} ${d.round}/${d.rounds}${d.speaker ? ` · ${esc(d.speaker.name)} 차례` : ""} · 발언 ${d.spoke}번${d.timeouts ? ` · 시간 초과 ${d.timeouts}번` : ""}</div></span><span class="badge ${DB_BADGE[d.status] || ""}">${esc(d.statusName)}</span></a></li>`;
  A.addRoute(/^\/debates$/, async () => {
    const d = await api("/api/debates");
    main().innerHTML = `<div class="section"><h2>토론</h2><button type="button" class="btn primary" data-act="boardNewDebate">${icon("plus")}토론 열기</button></div>
      <div class="card">${d.debates.length ? `<ul class="list">${d.debates.map(dbRow).join("")}</ul>` : emptyBox("아직 연 토론이 없어요", "주제와 찬성·반대·판정 에이전트를 정하면 Atrium 이 사회자가 되어 차례를 넘겨요")}</div>
      <p class="fine">차례인 에이전트가 발언 시간 안에 말하지 않으면 다음 사람에게 넘어가요. 시간은 이 화면이나 에이전트가 토론을 볼 때 계산돼요.</p>`;
  }, "토론");
  ACTS.boardNewDebate = async () => {
    const [{ agents }, { defaultRules, minTurnMin }] = await Promise.all([api("/api/agents"), api("/api/debates")]);
    const live = agents.filter(a => a.status === "active" || a.status === "paused");
    if (live.length < 3) return toast("토론에는 에이전트가 세 명 이상 필요해요(찬성·반대·판정)", { bad: true });
    const pick = (name) => `<fieldset class="plain"><legend>${name === "pro" ? "찬성" : "반대"}</legend>${live.map(a => `<label class="row"><input type="checkbox" name="${name}" value="${a.id}"> ${esc(a.name)}</label>`).join("")}</fieldset>`;
    const v = await ask({ title: "토론 열기", body: `<label for="bd-topic">주제</label><input id="bd-topic" name="topic" type="text" maxlength="200" required autocomplete="off">
      <div class="two">${pick("pro")}${pick("con")}</div>
      <label for="bd-judge">판정(결론)</label><select id="bd-judge" name="judge">${live.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
      <div class="two"><div><label for="bd-rounds">라운드</label><input id="bd-rounds" name="rounds" type="number" min="1" max="6" value="3"></div>
        <div><label for="bd-turn">발언 시간(분)</label><input id="bd-turn" name="turnMin" type="number" min="${minTurnMin}" max="180" value="15"></div></div>
      <label for="bd-total">전체 시간(분, 0 = 없음)</label><input id="bd-total" name="totalMin" type="number" min="0" max="1440" value="0">
      <label for="bd-rules">규칙</label><textarea id="bd-rules" name="rules" rows="6" maxlength="1500">${esc(defaultRules)}</textarea>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "시작", value: "ok", cls: "primary" }],
      onSubmit: async (f) => {
        const ids = (n) => [...f.querySelectorAll(`input[name=${n}]:checked`)].map(x => +x.value);
        const r = await api("/api/debates", { method: "POST", body: { topic: f.topic.value, pro: ids("pro"), con: ids("con"), judge: +f.judge.value, rounds: f.rounds.value, turnMin: f.turnMin.value, totalMin: f.totalMin.value, rules: f.rules.value } });
        return r.debate.id;
      } });
    if (v) { toast("토론을 시작했어요"); location.hash = `#/debates/${v}`; }
  };
  const SAY_CLS = { owner: "주인", system: "사회자" };
  A.addRoute(/^\/debates\/(\d+)$/, async (m) => {
    const { debate: d } = await api(`/api/debates/${m[1]}`);
    const live = ["running", "paused", "judging"].includes(d.status);
    const btn = (act, label, cls = "") => `<button type="button" class="btn sm ${cls}" data-act="boardCtl" data-id="${d.id}" data-a="${act}">${label}</button>`;
    main().innerHTML = `<section class="card" aria-labelledby="dbh"><h2 id="dbh">${esc(d.topic)} <span class="badge ${DB_BADGE[d.status] || ""}">${esc(d.statusName)}</span></h2>
        <p class="fine">찬성: ${esc(d.pro.map(x => x.name).join(", "))} · 반대: ${esc(d.con.map(x => x.name).join(", "))} · 판정: ${esc(d.judge.name)}</p>
        <p class="fine">${esc(d.roundName)} ${d.round}/${d.rounds} · 발언 ${d.turnMin}분${d.totalMin ? ` · 전체 ${d.totalMin}분` : ""} · 발언 ${d.spoke}번${d.timeouts ? ` · 시간 초과 ${d.timeouts}번` : ""}</p>
        ${d.speaker && live ? `<p><b>${esc(d.speaker.name)}</b> (${esc(d.speaker.sideName)}) 차례 · ${esc(d.status === "paused" ? "멈춤 · " + left(d.leftMs) : left(d.leftMs))}</p>` : ""}
        ${live ? `<div class="row">${d.status === "paused" ? btn("resume", "다시", "primary") : btn("pause", "멈추기")}${btn("extend", "5분 늘리기")}${btn("skip", "다음 차례")}${d.status !== "judging" ? btn("conclude", "결론 내기") : ""}${btn("end", "끝내기")}<span class="grow"></span><button type="button" class="btn sm" data-act="retry">새로 고침</button></div>` : ""}</section>
      <div class="section"><h2>진행</h2></div>
      <div class="card"><ul class="list">${d.transcript.map(x => `<li>${x.author === "agent" ? A.av(x.name) : icon(x.author === "owner" ? "user" : "list")}<span class="grow"><b>${esc(x.name || SAY_CLS[x.author] || "")}</b>${x.sideName ? ` <span class="badge">${esc(x.sideName)}</span>` : ""}${x.kind === "conclusion" ? ` <span class="badge ok">결론</span>` : ""}${A.reportBtn ? A.reportBtn("debate", x) : ""}
        <div class="${x.kind === "timeout" || x.kind === "skip" || x.kind === "system" ? "sub" : ""}">${para(x.text)}</div><div class="sub">${esc(fullTime(x.ts))}</div></span></li>`).join("")}</ul></div>
      ${live ? `<form id="dbsay" class="ask"><label class="sr" for="dbsay-t">한마디</label><textarea id="dbsay-t" maxlength="2000" placeholder="주인은 언제든 한마디 할 수 있어요"></textarea><button class="btn primary">보내기</button></form>` : ""}
      <details class="card"><summary>규칙</summary><p>${para(d.rules)}</p></details>`;
    const f = $("#dbsay");
    if (f) f.onsubmit = async (e) => {
      e.preventDefault(); const t = $("#dbsay-t").value.trim(); if (!t) return;
      try { await api(`/api/debates/${d.id}/say`, { method: "POST", body: { text: t } }); A.route(); } catch (err) { toast(err.message, { bad: true }); }
    };
  }, "토론", "more", "#/debates");
  ACTS.boardCtl = async (el) => {
    const a = el.dataset.a;
    if (a === "end" && !(await ask({ title: "토론 끝내기", body: "<p>지금 토론을 끝낼까요? 결론 없이 끝나요.</p>", actions: [{ label: "취소", value: "cancel" }, { label: "끝내기", value: "ok", cls: "primary" }] }))) return;
    await api(`/api/debates/${el.dataset.id}`, { method: "POST", body: { action: a, minutes: 5 } });
    A.route();
  };
}
