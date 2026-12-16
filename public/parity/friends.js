// 친구 · AI 일정 맞추기 화면 (phase1 에서 옮겨 옴)
// 화면: 더보기 → 친구(#/friends) · 친구 대화(#/friends/<친구 id>)
// 친구 방은 나와 친구만 본다. 연결된 봇은 못 본다. 일정 맞추기 때는 일정 내용 없이 빈 시간만 비교한다.
export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS, av, ago, hm, emptyBox } = A;
  const main = () => A.main;
  const $ = (s, el = document) => el.querySelector(s);
  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; };

  const line = (m) => m.author === "assist"
    ? `<li class="msg sys" data-id="${m.id}"><div class="grow"><div class="who"><b>${esc(m.name)}</b> <time datetime="${new Date(m.ts).toISOString()}">${hm(m.ts)}</time></div><div class="txt">${esc(m.text)}</div></div></li>`
    : `<li class="msg ${m.author === "owner" ? "owner mine" : "agent"}" data-id="${m.id}">${av(m.name, m.author === "owner" ? "owner" : "friend")}<div class="grow"><div class="who"><b>${esc(m.name)}</b> <time datetime="${new Date(m.ts).toISOString()}">${hm(m.ts)}</time></div><div class="txt">${esc(m.text)}</div></div></li>`;

  function meetCards(list) {
    const live = list.filter(m => !["agreed", "declined", "none"].includes(m.status) || Date.now() - m.updatedAt < 86400000);
    if (!live.length) return "";
    return live.map(m => {
      const stop = `<button type="button" class="btn sm" data-act="meetDo" data-do="decline" data-pid="${m.pid}">그만두기</button>`;
      const slotBtns = m.slots.map(s => `<button type="button" class="chip${m.choice?.at === s.at ? " on" : ""}" aria-pressed="${m.choice?.at === s.at}" data-act="meetDo" data-do="pick" data-at="${esc(s.at)}" data-pid="${m.pid}">${esc(s.label)}</button>`).join("");
      const head = `<div class="who"><b>${esc(m.title)}</b> <span class="fine">${m.minutes}분 · ${esc(m.statusName)}</span></div>`;
      let body = "";
      if (m.status === "asking") body = `<p class="fine">${esc(m.friend)}님 AI가 시간을 물어봐요. 알려주면 일정 내용 없이 둘 다 비는 후보만 골라 양쪽에 보여 줘요.</p><div class="row"><button type="button" class="btn sm primary" data-act="meetDo" data-do="share" data-pid="${m.pid}">빈 시간 알려주기</button>${stop}</div>`;
      else if (m.status === "waiting") body = `<p class="fine">${esc(m.friend)}님이 빈 시간을 알려줄지 정하는 중이에요.</p><div class="row">${stop}</div>`;
      else if (m.status === "none") body = `<p class="fine">둘 다 비는 시간이 없었어요. 기간이나 시간대를 넓혀 다시 해 보세요.</p>`;
      else if (m.status === "proposed") body = `<p class="fine">둘 다 비는 후보예요. 하나 고르면 ${esc(m.friend)}님이 확정해요.</p><div class="chips">${slotBtns}</div><div class="row">${stop}</div>`;
      else if (m.status === "picked" && !m.pickedByMe) body = `<p>${esc(m.friend)}님이 <b>${esc(m.choice.label)}</b> 를 골랐어요.</p><div class="row"><button type="button" class="btn sm primary" data-act="meetDo" data-do="confirm" data-pid="${m.pid}">확정하고 일정에 넣기</button>${stop}</div><p class="fine">다른 후보</p><div class="chips">${slotBtns}</div>`;
      else if (m.status === "picked") body = `<p><b>${esc(m.choice.label)}</b> 로 골랐어요. ${esc(m.friend)}님 확정을 기다려요.</p><div class="chips">${slotBtns}</div><div class="row">${stop}</div>`;
      else if (m.status === "agreed") body = `<p>확정: <b>${esc(m.choice?.label || "")}</b> · <a href="#/schedule">일정에서 보기</a></p>`;
      else body = `<p class="fine">그만둔 약속이에요.</p>`;
      return `<section class="note meet ${m.status}" aria-label="약속 ${esc(m.title)}">${head}${body}</section>`;
    }).join("");
  }

  // ---------- 목록 ----------
  async function viewList() {
    stop();
    const d = await api("/api/friends");
    const row = (f) => `<li><a class="rowbtn" href="#/friends/${esc(f.uid)}">${av(f.name, "friend")}<span class="grow"><b>${esc(f.name)}</b>${f.unread ? ` <span class="badge accent">새 글 ${f.unread}</span>` : ""}${f.openMeets ? ` <span class="badge">약속 ${f.openMeets}</span>` : ""}${f.status !== "ok" ? ` <span class="badge">끊김</span>` : ""}
      <div class="sub">${f.last ? `${esc(f.last.name)}: ${esc(f.last.text)}` : "아직 글이 없어요"}</div>${f.lastAt ? `<div class="fine">${esc(ago(f.lastAt))}</div>` : ""}</span>${icon("next")}</a></li>`;
    main().innerHTML = `
      <section class="card bare"><h2>${icon("chat")}친구</h2>
        <p class="fine">다른 Atrium 사용자와 대화하고, 서로의 AI가 일정 내용 없이 빈 시간만 비교해 약속을 잡아요. 연결된 봇은 친구 대화를 못 봐요.</p>
        <div class="row"><button type="button" class="btn primary" data-act="friendAdd">${icon("plus")}친구 추가</button></div></section>
      ${d.meets.length ? `<section class="card"><h2>${icon("cal")}진행 중인 약속</h2><ul class="list">${d.meets.map(m => `<li><a class="rowbtn" href="#/friends/${esc(m.uid)}"><span class="grow"><b>${esc(m.title)}</b> · ${esc(m.friend)}<div class="sub">${esc(m.statusName)}${m.choice ? ` · ${esc(m.choice.label)}` : ""}</div></span>${icon("next")}</a></li>`).join("")}</ul></section>` : ""}
      <section class="card"><h2>친구 <span class="fine">${d.friends.length}명</span></h2>${d.friends.length ? `<ul class="list">${d.friends.map(row).join("")}</ul>` : emptyBox("아직 친구가 없어요", "친구 코드를 만들어 보내거나, 받은 코드를 넣어 주세요")}</section>`;
  }

  // ---------- 대화 ----------
  async function viewConv(m) {
    stop();
    const uid = m[1];
    const d = await api(`/api/friends/${uid}`);
    const f = d.friend, gone = f.status !== "ok";
    let meets = d.meets;
    main().innerHTML = `
      <section class="card chatcard" aria-labelledby="frtitle">
        <h2 id="frtitle">${esc(f.name)} <span class="fine">친구</span></h2>
        <p class="fine">나와 ${esc(f.name)}님만 봐요 · 연결된 봇은 못 봐요 · 내 빈 시간: ${f.shareFree ? "자동으로 알려주기" : "물어보고 알려주기"}</p>
        <div class="row">${gone ? "" : `<button type="button" class="btn sm primary" data-act="meetNew" data-uid="${esc(uid)}">${icon("cal")}일정 맞추기</button>`}<button type="button" class="btn sm" data-act="friendSet" data-uid="${esc(uid)}" data-name="${esc(f.name)}" data-share="${f.shareFree ? 1 : 0}">친구 설정</button></div>
        <div id="frmeets">${meetCards(meets)}</div>
        <ol class="msgs" id="frmsgs" aria-live="polite">${d.messages.length ? d.messages.map(line).join("") : `<li class="empty">아직 글이 없어요</li>`}</ol>
        ${gone ? `<p class="note">${esc(f.name)}님과 친구가 끊겨서 보낼 수 없어요.</p>` : `<form id="frform" class="ask"><label class="sr" for="frtext">${esc(f.name)}님에게 보낼 글</label><textarea id="frtext" maxlength="2000" placeholder="${esc(f.name)}님에게 메시지"></textarea><button class="btn primary">보내기</button></form>
        <p class="hint">비밀번호·카드번호 같은 값은 친구에게도 보내지 않아요.</p>`}
      </section>`;
    const box = $("#frmsgs"); box.scrollTop = box.scrollHeight;
    let lastId = d.messages.at(-1)?.id || 0;
    const add = (x) => { if (x.id <= lastId) return; lastId = x.id; const l = $("#frmsgs"); if (!l) return; l.querySelector(".empty")?.remove(); l.insertAdjacentHTML("beforeend", line(x)); l.scrollTop = l.scrollHeight; };
    const form = $("#frform");
    if (form) {
      const ta = $("#frtext");
      ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return ta.focus();
        const btn = form.querySelector("button"); btn.disabled = true;
        try { const r = await api(`/api/friends/${uid}/messages`, { method: "POST", body: { text } }); ta.value = ""; add(r.message); }
        catch (err) { toast(err.message, { bad: true }); } finally { btn.disabled = false; ta.focus(); }
      };
    }
    const here = location.hash;
    const pull = async () => {
      try {
        const r = await api(`/api/friends/${uid}`); for (const x of r.messages) add(x);
        if (JSON.stringify(r.meets) !== JSON.stringify(meets) && $("#frmeets")) { meets = r.meets; $("#frmeets").innerHTML = meetCards(meets); }
      } catch {}
    };
    timer = setInterval(() => { if (location.hash !== here) return stop(); if (document.hidden) return; pull(); }, 4000);
  }

  // ---------- 동작 ----------
  ACTS.meetDo = async (el) => {
    const d = el.dataset;
    if (d.do === "decline" && !(await ask({ title: "약속 맞추기 그만두기", body: "<p>이 약속 맞추기를 그만둘까요? 친구 쪽에도 알려요.</p>", actions: [{ label: "취소", value: "cancel" }, { label: "그만두기", value: "ok", cls: "danger" }] }))) return;
    el.disabled = true;
    try {
      const r = await api(`/api/meets/${d.pid}/${d.do}`, { method: "POST", body: d.at ? { at: d.at } : {} });
      toast(d.do === "share" ? "빈 시간을 비교했어요" : d.do === "pick" ? "골랐어요. 친구가 확정하면 일정에 들어가요" : d.do === "confirm" ? (r.meet.status === "agreed" ? "확정! 내 일정에 넣었어요" : "확정했어요") : "그만뒀어요");
    } catch (e) { toast(e.message, { bad: true }); }
    A.route();
  };
  ACTS.meetNew = async (el) => {
    const r = await ask({ title: "AI 일정 맞추기",
      body: `<p class="fine">일정 이름·장소는 보내지 않고, 이 범위에서 비어 있는 시작 시각만 친구 AI와 비교해요.</p>
        <label for="mt">약속 이름</label><input id="mt" name="mt" maxlength="60" required placeholder="예: 저녁">
        <label for="mm">길이</label><select id="mm" name="mm">${[30, 60, 90, 120, 180].map(x => `<option value="${x}" ${x === 60 ? "selected" : ""}>${x}분</option>`).join("")}</select>
        <label for="md">기간</label><select id="md" name="md">${[3, 7, 14, 31].map(x => `<option value="${x}" ${x === 7 ? "selected" : ""}>오늘부터 ${x}일</option>`).join("")}</select>
        <div class="row"><span class="grow"><label for="mf">시간대 시작</label><input id="mf" name="mf" type="time" value="10:00" step="1800"></span><span class="grow"><label for="mto">끝</label><input id="mto" name="mto" type="time" value="22:00" step="1800"></span></div>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "친구 AI에게 물어보기", value: "ok", cls: "primary" }],
      onSubmit: () => api(`/api/friends/${el.dataset.uid}/meet`, { method: "POST", body: { title: $("#mt").value, minutes: +$("#mm").value, days: +$("#md").value, from: $("#mf").value, to: $("#mto").value } }) });
    if (r?.meet) { toast(r.meet.status === "proposed" ? "둘 다 비는 후보가 나왔어요" : "친구 AI에게 물어봤어요"); A.route(); }
  };
  ACTS.friendAdd = async () => {
    const r = await ask({ title: "친구 추가",
      body: `<p class="fine">친구 코드는 24시간, 한 번만 쓸 수 있어요.</p>
        <h3>내 코드 보내기</h3><button type="button" class="btn sm" id="frmake">친구 코드 만들기</button>
        <div id="frout" hidden><p>코드: <b id="frcode"></b></p><label for="frtxt">보낼 글</label><textarea id="frtxt" readonly rows="3"></textarea><button type="button" class="btn sm" id="frcopy">복사</button></div>
        <h3>받은 코드 넣기</h3><label for="fc">친구 코드</label><input id="fc" name="fc" maxlength="12" autocomplete="off" placeholder="예: 7KQ2-MXPA">`,
      actions: [{ label: "닫기", value: "cancel" }, { label: "친구 맺기", value: "ok", cls: "primary" }],
      onOpen: () => {
        $("#frmake").onclick = async () => { try { const c = await api("/api/friends/code", { method: "POST", body: {} }); $("#frcode").textContent = c.code; $("#frtxt").value = c.share; $("#frout").hidden = false; } catch (e) { toast(e.message, { bad: true }); } };
        $("#frcopy").onclick = async () => { try { await navigator.clipboard.writeText($("#frtxt").value); toast("복사했어요"); } catch { $("#frtxt").select(); } };
      },
      onSubmit: () => { if (!$("#fc").value.trim()) throw new Error("받은 친구 코드를 넣어 주세요"); return api("/api/friends/accept", { method: "POST", body: { code: $("#fc").value } }); } });
    if (r?.friend) { toast(`${r.friend.name}님과 친구가 됐어요`); location.hash = `#/friends/${r.friend.uid}`; }
  };
  ACTS.friendSet = async (el) => {
    const d = el.dataset;
    const v = await ask({ title: `${d.name}님 설정`,
      body: `<fieldset><legend>내 빈 시간</legend>
        <label><input type="radio" name="sh" value="0" ${d.share === "1" ? "" : "checked"}> 물어보고 알려주기 (기본)</label>
        <label><input type="radio" name="sh" value="1" ${d.share === "1" ? "checked" : ""}> 자동으로 알려주기</label></fieldset>
        <p class="fine">어느 쪽이든 일정 내용은 보내지 않고 빈 시각만 비교해요.</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "친구 끊기", value: "del", cls: "danger" }, { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: async (val) => {
        if (val === "del") { if (!confirm(`${d.name}님과 친구를 끊을까요? 내 쪽 대화와 약속 기록이 지워져요.`)) return false; await api(`/api/friends/${d.uid}`, { method: "DELETE" }); return "deleted"; }
        return api(`/api/friends/${d.uid}`, { method: "PATCH", body: { shareFree: document.querySelector("input[name=sh]:checked")?.value === "1" } });
      } });
    if (v === "deleted") { toast("친구를 끊었어요"); location.hash = "#/friends"; }
    else if (v) { toast("저장했어요"); A.route(); }
  };

  A.addRoute(/^\/friends$/, viewList, "친구");
  A.addRoute(/^\/friends\/([a-z0-9]{6,16})$/, viewConv, "친구", "more", "#/friends");
  A.addMore("#/friends", "user", "친구", "다른 사람과 대화 · AI끼리 빈 시간만 비교해 약속 잡기");
}
