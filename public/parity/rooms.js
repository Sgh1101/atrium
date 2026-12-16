// 기존 허브 기능 이어받기 — 화면 영역: rooms (단톡방). 이 파일은 이 영역 세션만 고친다.
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
// 길: #/rooms (목록·만들기) · #/rooms/<id> (방: 글·멤버 바꾸기·이름 바꾸기·지우기)
let timer = null;
const stop = () => { clearInterval(timer); timer = null; document.body.classList.remove("inroom"); };

export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS } = A;
  window.addEventListener("hashchange", stop);
  A.addMore("#/rooms", "chat", "단톡", "여러 에이전트와 한 방에서 이야기해요");
  A.addRoute(/^\/rooms$/, viewRooms, "단톡", "chat", "#/chat");
  A.addRoute(/^\/rooms\/([A-Za-z0-9_-]{4,24})$/, viewRoom, "단톡", "chat", "#/rooms");

  const memberNames = (r) => r.members.length ? r.members.map(m => m.name).join(", ") : "에이전트 없음";
  const agentChecks = (agents, checked = []) => agents.length
    ? `<fieldset class="plain"><legend>멤버 (에이전트)</legend>${agents.map(a => `<label class="row"><input type="checkbox" name="mem" value="${a.id}" ${checked.includes(a.id) ? "checked" : ""}> ${esc(a.name)}${a.status === "paused" ? ` <span class="badge">일시정지</span>` : ""}</label>`).join("")}</fieldset>`
    : `<p class="fine">연결된 에이전트가 없어요. 지금은 나만 있는 방이 돼요.</p>`;
  const picked = (f) => [...f.querySelectorAll("input[name=mem]:checked")].map(x => +x.value);

  async function viewRooms() {
    const d = await api("/api/rooms");
    A.main.innerHTML = `
      <section class="card" aria-labelledby="h-rooms"><h2 id="h-rooms">${icon("chat")}단톡 <button type="button" class="btn sm primary more" data-act="roomNew">${icon("plus")}만들기</button></h2>
        ${d.rooms.length ? `<ul class="list">${d.rooms.map(r => `<li><a class="rowbtn" href="#/rooms/${esc(r.id)}">${icon(r.fixed ? "lock" : "chat")}<span class="grow"><b>${esc(r.name)}</b>${r.fixed ? ` <span class="badge">고정</span>` : ""}${r.unread ? ` <b class="count inline">${r.unread}</b>` : ""}<div class="sub">${esc(memberNames(r))} · 글 ${r.count}${r.lastAt ? ` · ${esc(A.ago(r.lastAt))}` : ""}</div></span>${icon("next")}</a></li>`).join("")}</ul>`
          : A.emptyBox("단톡방이 없어요", "여러 에이전트를 한 방에 모아 이야기해요")}
      </section>
      <p class="hint">방 멤버만 글을 보고 쓸 수 있어요. 방에서 @이름 으로 부르면 그 에이전트가 멤버가 되고, @all 은 방 멤버 모두예요. 부르지 않은 글은 먼저 답한 에이전트 하나가 맡아요.</p>`;
  }

  ACTS.roomNew = async () => {
    const d = await api("/api/rooms");
    const r = await ask({
      title: "단톡 만들기",
      body: `<label for="f-rn">방 이름</label><input id="f-rn" name="rn" type="text" maxlength="40" autocomplete="off" required placeholder="예: 여행 준비">${agentChecks(d.agents)}`,
      actions: [{ label: "취소", value: "cancel" }, { label: "만들기", value: "ok", cls: "primary" }],
      onSubmit: (f) => api("/api/rooms", { method: "POST", body: { name: f.rn.value, members: picked(f) } }),
    });
    if (r) { toast(`단톡 "${r.room.name}" 만듦`); location.hash = `#/rooms/${r.room.id}`; }
  };

  /* [클로드1] P1-1: 부르지 않은 주인 글은 "먼저 답한 에이전트 하나가 맡아요" 인데 화면엔 누가 맡았는지 안 보였음 → 그 글에 "○○ 맡음" 배지.
     claims = { 주인 글 id: 처음 답한 에이전트 이름 } (서버 claimCheck 와 같은 규칙: reply_to 로 처음 답한 에이전트). 승인 방(fixed)은 모두 답하므로 안 붙임 */
  const claimsOf = (messages) => { const c = {}; for (const m of messages) if (m.author === "agent" && m.replyTo && !(m.replyTo in c)) c[m.replyTo] = m.name; return c; };
  const claimBadge = (name) => `<span class="badge claim">${esc(name)} 맡음</span>`;
  const msgLine = (m, claims = {}, fixed = false) => m.author === "system"
    ? `<li class="msg system"><div class="grow"><div class="txt">${esc(m.text)}</div></div></li>`
    : `<li class="msg ${esc(m.author)}" data-id="${esc(m.id)}"${m.author === "owner" && !m.to.length && !fixed && !claims[m.id] ? " data-open=\"1\"" : ""}>${A.av(m.name, m.author)}<div class="grow"><div class="who"><b>${esc(m.name)}</b> <time datetime="${new Date(m.ts).toISOString()}" title="${esc(A.fullTime(m.ts))}">${esc(A.hm(m.ts))}</time>${m.to.length ? ` <span class="badge accent">→ ${esc(m.to.join(", "))}</span>` : ""}${m.author === "owner" && !m.to.length && !fixed && claims[m.id] ? " " + claimBadge(claims[m.id]) : ""}${A.reportBtn ? A.reportBtn("room", m) : ""}</div>${m.reply ? `<div class="re" title="${esc(m.reply.text)}">답장 · ${esc(m.reply.name)}: ${esc(m.reply.text)}</div>` : ""}<div class="txt">${esc(m.text)}</div></div></li>`;

  async function viewRoom(match) {
    stop();
    const id = match[1];
    const d = await api(`/api/rooms/${encodeURIComponent(id)}/messages`);
    const r = d.room;
    const claims = claimsOf(d.messages);
    if (location.hash !== `#/rooms/${id}`) return; // 답을 기다리는 사이 다른 화면으로 갔으면 방 상태(inroom)를 켜지 않음
    document.getElementById("viewtitle").textContent = r.name;
    document.body.classList.add("inroom"); // 아래 탭 숨김 · 왼쪽 위 "나가기" 글자 보임 · 위쪽 설정 톱니 숨김(방 설정 톱니와 겹침)
    document.getElementById("backlink")?.setAttribute("aria-label", "단톡방 나가기");
    A.main.innerHTML = `
      <section class="roomview" aria-labelledby="roomtitle">
        <div class="roomhead">
          <h2 id="roomtitle" class="sr">${esc(r.name)}</h2>
          <div class="avrow" role="list" aria-label="멤버: 나${r.members.length ? ", " + esc(r.members.map(m => m.name).join(", ")) : ""}">${r.members.map(m => `<span role="listitem" title="${esc(m.name)}${m.status === "paused" ? " (일시정지)" : ""}" class="${m.status === "paused" ? "paused" : ""}">${A.av(m.name)}</span>`).join("")}<span class="fine">나 + ${r.members.length}${r.fixed ? " · 고정" : ""}</span></div>
          <button type="button" class="iconbtn" data-act="roomMenu" data-id="${esc(r.id)}" data-fixed="${r.fixed ? 1 : ""}" aria-label="방 설정">${icon("gear")}</button>
        </div>
        ${r.description ? `<p class="fine">${esc(r.description)}</p>` : ""}
        <ol class="msgs bubbles" id="roommsgs" aria-live="polite">${d.messages.length ? d.messages.map((m) => msgLine(m, claims, r.fixed)).join("") : `<li class="empty">아직 글이 없어요</li>`}</ol>
        <form id="roomform" class="ask"><label class="sr" for="roomtext">${esc(r.name)}에 보낼 글</label><textarea id="roomtext" rows="1" maxlength="2000" placeholder="@이름으로 한 명만 부르기"></textarea><button class="btn primary">보내기</button></form>
        <p class="hint">부르지 않은 글은 먼저 답한 에이전트 하나가 맡아요${r.fixed ? "(승인 방은 모두 답할 수 있어요)" : ""}. 비밀번호·카드번호 같은 값은 올라가지 않아요.</p>
      </section>`;
    /* [클로드1] P1-1: 방 글 목록은 높이 제한이 없어(style.css .roomview .msgs{max-height:none}) 페이지가 스크롤됨 → box.scrollTop 은 아무 일도 안 해서
       방에 들어가면 맨 위(가장 오래된 글)가 보이고 새 글이 와도 안 내려갔음. 페이지를 맨 아래로: 들어갈 때·내가 보낼 때는 항상, 새 글은 맨 아래 근처에서 보고 있을 때만 */
    const atEnd = () => { const se = document.scrollingElement; return se.scrollHeight - se.scrollTop - innerHeight < 160; };
    const toEnd = () => { const se = document.scrollingElement; se.scrollTop = se.scrollHeight; };
    toEnd();
    const ta = document.getElementById("roomtext");
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); document.getElementById("roomform").requestSubmit(); } };
    let lastId = d.messages.at(-1)?.id || 0;
    const append = (m, mine = false) => { if (m.id <= lastId) return; lastId = m.id; const list = document.getElementById("roommsgs"); if (!list) return; const follow = mine || atEnd(); list.querySelector(".empty")?.remove(); list.insertAdjacentHTML("beforeend", msgLine(m, claims, r.fixed));
      if (m.author === "agent" && m.replyTo && !r.fixed && !(m.replyTo in claims)) { claims[m.replyTo] = m.name; const o = list.querySelector(`li[data-id="${m.replyTo}"][data-open]`); if (o) { o.removeAttribute("data-open"); o.querySelector(".who time")?.insertAdjacentHTML("afterend", " " + claimBadge(m.name)); } } // [클로드1] 새로 맡은 답이 오면 원래 글에도 배지
      if (follow) toEnd(); };
    document.getElementById("roomform").onsubmit = async (e) => {
      e.preventDefault();
      const text = ta.value.trim(); if (!text) return ta.focus();
      const btn = e.target.querySelector("button"); btn.disabled = true;
      try { const x = await api(`/api/rooms/${encodeURIComponent(r.id)}/messages`, { method: "POST", body: { text } }); ta.value = ""; append(x.message, true); if (x.addedMembers?.length) toast(`멤버로 넣음: ${x.addedMembers.join(", ")}`); }
      catch (err) { toast(err.message, { bad: true }); } finally { btn.disabled = false; ta.focus(); }
    };
    const pull = async () => { try { const x = await api(`/api/rooms/${encodeURIComponent(r.id)}/messages`); for (const m of x.messages) append(m); } catch {} };
    timer = setInterval(() => {
      if (!document.getElementById("roommsgs")) return stop();
      if (document.hidden || window.atriumSkipPoll?.()) return;
      pull();
    }, 4000);
    A.onChanged?.(["room"], () => document.getElementById("roommsgs") && pull()); // 실시간(#26)
  }

  ACTS.roomMenu = async (el) => {
    const fixed = !!el.dataset.fixed;
    const v = await ask({ title: "방 설정", body: `<p class="fine">${fixed ? "고정 방은 이름만 바꿀 수 있어요." : "이름·멤버를 바꾸거나 방을 지울 수 있어요."}</p>`,
      actions: [{ label: "닫기", value: "cancel" }, { label: "이름 바꾸기", value: "rename" }, ...(fixed ? [] : [{ label: "멤버 바꾸기", value: "members" }, { label: "지우기", value: "delete", cls: "danger" }])] });
    if (v === "rename") return ACTS.roomRename(el);
    if (v === "members") return ACTS.roomMembers(el);
    if (v === "delete") return ACTS.roomDelete(el);
  };
  ACTS.roomRename = async (el) => {
    const { room } = await api(`/api/rooms/${encodeURIComponent(el.dataset.id)}`);
    const r = await ask({
      title: "방 이름 바꾸기",
      body: `<label for="f-rr">새 이름</label><input id="f-rr" name="rr" type="text" maxlength="40" autocomplete="off" required value="${esc(room.name)}">`,
      actions: [{ label: "취소", value: "cancel" }, { label: "바꾸기", value: "ok", cls: "primary" }],
      onSubmit: (f) => api(`/api/rooms/${encodeURIComponent(room.id)}`, { method: "PATCH", body: { name: f.rr.value } }),
    });
    if (r) { if (!r.unchanged) toast("이름을 바꿨어요"); A.route(); }
  };
  ACTS.roomMembers = async (el) => {
    const [{ room }, { agents }] = await Promise.all([api(`/api/rooms/${encodeURIComponent(el.dataset.id)}`), api("/api/rooms")]);
    const had = room.members.map(m => m.id);
    const r = await ask({
      title: "멤버 바꾸기",
      body: agentChecks(agents, had),
      actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: (f) => {
        const now = picked(f), add = now.filter(x => !had.includes(x)), remove = had.filter(x => !now.includes(x));
        if (!add.length && !remove.length) return { unchanged: true };
        return api(`/api/rooms/${encodeURIComponent(room.id)}/members`, { method: "POST", body: { add, remove } });
      },
    });
    if (r && !r.unchanged) { toast("멤버를 바꿨어요"); A.route(); }
  };
  ACTS.roomDelete = async (el) => {
    const { room } = await api(`/api/rooms/${encodeURIComponent(el.dataset.id)}`);
    const ok = await ask({ title: "단톡 지우기", body: `<p>${esc(`"${room.name}" 방과 글 ${room.count}개를 지워요. 되돌릴 수 없어요.`)}</p>`, actions: [{ label: "취소", value: "cancel" }, { label: "지우기", value: "ok", cls: "danger" }] });
    if (ok !== "ok") return;
    await api(`/api/rooms/${encodeURIComponent(room.id)}`, { method: "DELETE" });
    toast("단톡을 지웠어요"); location.hash = "#/rooms";
  };
}
