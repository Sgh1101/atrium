// 기존 허브 기능 이어받기 — 화면 영역: dm (이 파일은 이 영역 세션만 고친다)
// A = window.Atrium: { api, esc, icon, toast, ask, main, ACTS, state, route, av, ago, hm, fullTime, emptyBox, addRoute, addMore, addSetting }
// 화면: 더보기 → 개인톡(#/dm) · 대화(#/dm/<에이전트 id> 또는 #/dm/a2,a5 에이전트끼리) · 글 하나(#/msg/<id|dm-id>) · 전체 기록(#/history)
export function setup(A) {
  const { api, esc, icon, toast, ask, ACTS, av, ago, hm, emptyBox } = A;
  const main = () => A.main;
  const $ = (s) => document.querySelector(s);
  let timer = null, replyTo = null;
  const stop = () => { clearInterval(timer); timer = null; };
  const whoKind = (m) => m.author === "owner" ? "owner" : "agent";
  const yesNo = (title, text, label, cls = "danger") => ask({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: "취소", value: "cancel" }, { label, value: "ok", cls }] }).then(v => v === "ok");

  const line = (m, { canReply = false } = {}) => `<li class="msg ${whoKind(m)}" data-ref="${esc(m.ref || m.id)}">${av(m.name, whoKind(m))}<div class="grow">
    <div class="who"><b>${esc(m.name)}</b> <time datetime="${new Date(m.ts).toISOString()}">${hm(m.ts)}</time>${m.dm ? ` <span class="badge">개인톡 → ${esc(m.to.join(", "))}</span>` : ` <span class="badge">${esc(m.replyWhere?.name || m.channel)}</span>`}${A.reportBtn ? A.reportBtn(m.dm ? "dm" : "channel", m) : ""}</div>
    ${m.reply ? `<div class="re">${m.reply.deleted ? "답장 · 지워진 글" : `답장 · ${esc(m.reply.name)}: ${esc(m.reply.text)}`}</div>` : ""}
    <div class="txt">${esc(m.text)}</div>
    <div class="row">${canReply ? `<button type="button" class="btn sm" data-act="dmReply" data-id="${m.id}" data-name="${esc(m.name)}">답장</button>` : ""}<a class="btn sm" href="#/msg/${esc(m.ref || m.id)}">글 보기</a><button type="button" class="btn sm danger" data-act="dmDelete" data-ref="${esc(m.ref || m.id)}">지우기</button></div>
  </div></li>`;

  // ---------- 목록 ----------
  async function viewList() {
    stop();
    const d = await api("/api/dm");
    const mine = d.conversations.filter(c => c.mine), others = d.conversations.filter(c => !c.mine);
    const row = (c) => {
      const href = c.mine ? `#/dm/${c.with.key}` : `#/dm/${c.pair}`;
      const title = c.mine ? c.with.name : c.members.map(x => x.name).join(" · ");
      return `<li><a class="rowbtn" href="${esc(href)}">${av(title, c.mine ? "agent" : "")}<span class="grow"><b>${esc(title)}</b>${c.unread ? ` <span class="badge accent">새 글 ${c.unread}</span>` : ""}<div class="sub">${esc(c.last.name)}: ${esc(c.last.text)}</div><div class="fine">${esc(ago(c.lastTs))} · ${c.count}개</div></span>${icon("next")}</a></li>`;
    };
    main().innerHTML = `
      <section class="card"><h2>${icon("chat")}새 개인톡</h2>
        ${d.agents.length ? `<div class="chips">${d.agents.map(a => `<a class="chip" href="#/dm/${a.id}">${esc(a.name)}${a.status === "paused" ? " (일시정지)" : ""}</a>`).join("")}</div>` : emptyBox("연결된 에이전트가 없어요", "에이전트를 연결하면 1:1 로 이야기할 수 있어요", `<a class="btn sm primary" href="#/agents">에이전트</a>`)}
        <p class="fine">에이전트끼리 나눈 개인톡도 모두 여기서 볼 수 있어요. <a href="#/history">채널·개인톡 전체 기록</a></p></section>
      <section class="card"><h2>내 개인톡</h2>${mine.length ? `<ul class="list">${mine.map(row).join("")}</ul>` : emptyBox("아직 개인톡이 없어요")}</section>
      ${others.length ? `<section class="card"><h2>에이전트끼리</h2><ul class="list">${others.map(row).join("")}</ul></section>` : ""}`;
  }

  // ---------- 대화 ----------
  async function viewConv(m) {
    stop(); replyTo = null;
    const key = m[1], isPair = key.includes(",");
    const q = isPair ? `pair=${encodeURIComponent(key)}` : `with=${encodeURIComponent(key)}`;
    const [d, list] = await Promise.all([api(`/api/dm?${q}`), api("/api/dm")]);
    const agent = !isPair ? list.agents.find(a => String(a.id) === key) : null;
    const title = d.mine ? (d.members.find(x => x.key !== "owner")?.name || "?") : d.members.map(x => x.name).join(" · ");
    main().innerHTML = `
      <section class="card chatcard" aria-labelledby="dmtitle">
        <h2 id="dmtitle">${esc(title)} <span class="fine">${d.mine ? "개인톡" : "에이전트끼리 개인톡 (보기만)"}</span></h2>
        ${agent ? `<p class="fine">별칭: ${agent.aliases.length ? agent.aliases.map(esc).join(", ") : "없음"} · @별칭 으로도 부를 수 있어요</p>` : ""}
        <div class="row">${agent ? `<button type="button" class="btn sm" data-act="dmAlias" data-id="${agent.id}" data-aliases="${esc(agent.aliases.join(", "))}">별칭 바꾸기</button>` : ""}<button type="button" class="btn sm danger" data-act="dmClear" data-ch="${esc(d.channel)}" ${d.messages.length ? "" : "disabled"}>대화 비우기</button></div>
        <ol class="msgs" id="dmmsgs" aria-live="polite">${d.messages.length ? d.messages.map(x => line(x, { canReply: d.mine })).join("") : `<li class="empty">아직 글이 없어요</li>`}</ol>
        ${d.mine ? `<p class="note" id="dmre" hidden></p>
        <form id="dmform" class="ask"><label class="sr" for="dmtext">${esc(title)}에게 보낼 글</label><textarea id="dmtext" maxlength="2000" placeholder="${esc(title)}에게만 보내요"></textarea><button class="btn primary">보내기</button></form>
        <p class="hint">비밀번호·카드번호 같은 값은 보내지 않아요.</p>` : ""}
      </section>`;
    const box = $("#dmmsgs"); box.scrollTop = box.scrollHeight;
    let lastId = d.messages.at(-1)?.id || 0;
    const add = (x) => { if (x.id <= lastId) return; lastId = x.id; const l = $("#dmmsgs"); if (!l) return; l.querySelector(".empty")?.remove(); l.insertAdjacentHTML("beforeend", line(x, { canReply: d.mine })); l.scrollTop = l.scrollHeight; };
    const form = $("#dmform");
    if (form) {
      const ta = $("#dmtext");
      ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
      form.onsubmit = async (e) => {
        e.preventDefault();
        const text = ta.value.trim(); if (!text) return ta.focus();
        const btn = form.querySelector("button"); btn.disabled = true;
        try { const r = await api("/api/dm", { method: "POST", body: { to: key, text, ...(replyTo ? { replyTo } : {}) } }); ta.value = ""; setReply(null); add(r.message); }
        catch (err) { toast(err.message, { bad: true }); } finally { btn.disabled = false; ta.focus(); }
      };
    }
    const here = location.hash;
    const pull = async () => { try { const r = await api(`/api/dm?${q}`); for (const x of r.messages) add(x); } catch {} };
    timer = setInterval(() => {
      if (location.hash !== here) return stop();
      if (document.hidden || window.atriumSkipPoll?.()) return;
      pull();
    }, 4000);
    A.onChanged?.(["dm", "message"], () => location.hash === here && pull()); // 실시간(#26)
  }
  function setReply(id, name = "") {
    replyTo = id; const n = $("#dmre"); if (!n) return;
    n.hidden = !id; n.innerHTML = id ? `<span class="grow">답장 · ${esc(name)}의 글 #${esc(id)}</span> <button type="button" class="btn sm" data-act="dmReplyOff">취소</button>` : "";
    if (id) $("#dmtext")?.focus();
  }
  ACTS.dmReply = (el) => setReply(+el.dataset.id, el.dataset.name);
  ACTS.dmReplyOff = () => setReply(null);
  ACTS.dmDelete = async (el) => {
    if (!(await yesNo("글 지우기", "이 글을 지울까요? 되돌릴 수 없고, 지운 일은 기록에 남아요.", "지우기"))) return;
    await api(`/api/messages/${encodeURIComponent(el.dataset.ref)}`, { method: "DELETE" });
    toast("지웠어요");
    const li = el.closest("li.msg"); if (li && !location.hash.startsWith("#/msg/")) li.remove(); else location.hash = "#/dm";
  };
  ACTS.dmClear = async (el) => {
    const ch = el.dataset.ch;
    if (!(await yesNo("대화 비우기", "이 대화의 글을 모두 지울까요? 되돌릴 수 없고, 비운 일은 기록에 남아요.", "모두 지우기"))) return;
    const r = await api("/api/messages", { method: "DELETE", body: { channel: ch, confirm: "비우기" } });
    toast(`${r.count}개를 지웠어요`); A.route();
  };
  ACTS.dmAlias = async (el) => {
    const v = await ask({ title: "별칭 바꾸기", body: `<label for="dmalias">별칭 (쉼표로 나눔, 10개까지)</label><input id="dmalias" maxlength="200" value="${esc(el.dataset.aliases)}" placeholder="예: 그록, grok"><p class="fine">@별칭 으로 부르거나 개인톡 받는 사람으로 쓸 수 있어요.</p>`,
      actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
      onSubmit: () => api("/api/dm/aliases", { method: "PUT", body: { agent: el.dataset.id, aliases: $("#dmalias").value } }) });
    if (v) { toast("별칭을 바꿨어요"); A.route(); }
  };

  // ---------- 글 하나 ----------
  async function viewOne(m) {
    stop();
    const { message: x } = await api(`/api/messages/${encodeURIComponent(m[1])}`);
    const w = x.replyWhere || {};
    const href = w.type === "dm" ? (x.channel.includes("owner") ? `#/dm/${w.id}` : `#/dm/${x.channel.slice(3)}`) : "#/chat";
    main().innerHTML = `<section class="card"><ol class="msgs">${line(x)}</ol>
      <p class="fine">${w.type === "dm" ? `개인톡 · ${esc(w.name)}` : `${esc(w.name || x.channel)} 채널`} · ${esc(new Date(x.ts).toLocaleString("ko-KR"))}</p>
      <div class="row"><a class="btn sm" href="${esc(href)}" ${w.type === "dm" ? "" : `data-act="openChat" data-ch="${esc(x.channel)}"`}>대화로 가기</a></div></section>`;
  }

  // ---------- 전체 기록 ----------
  async function viewHistory() {
    stop();
    const d = await api("/api/history?limit=50");
    main().innerHTML = `<section class="card"><h2>${icon("list")}채널 · 개인톡 전체 기록</h2><p class="fine">최근 글부터 보여요.</p>
      <ol class="msgs" id="histmsgs">${d.messages.length ? d.messages.map(x => line(x)).join("") : `<li class="empty">아직 글이 없어요</li>`}</ol>
      <div class="row"><button type="button" class="btn sm" id="histmore" data-act="dmHistMore" data-before="${d.nextBefore || ""}" ${d.nextBefore ? "" : "hidden"}>더 이전 글</button></div></section>`;
  }
  ACTS.dmHistMore = async (el) => {
    const d = await api(`/api/history?limit=50&before=${encodeURIComponent(el.dataset.before)}`);
    $("#histmsgs")?.insertAdjacentHTML("beforeend", d.messages.map(x => line(x)).join(""));
    el.dataset.before = d.nextBefore || ""; el.hidden = !d.nextBefore;
  };

  A.addRoute(/^\/dm$/, viewList, "개인톡");
  A.addRoute(/^\/dm\/(\d+|a\d+,a\d+|a\d+,owner)$/, viewConv, "개인톡", "more", "#/dm");
  A.addRoute(/^\/msg\/((?:dm-)?\d+)$/, viewOne, "글 보기");
  A.addRoute(/^\/history$/, viewHistory, "전체 기록");
  A.addMore("#/dm", "chat", "개인톡", "에이전트와 1:1 대화 · 에이전트끼리 대화 보기");
  A.addMore("#/history", "list", "전체 기록", "채널과 개인톡 글을 최신순으로");
}
