// Atrium 화면. 서버 데이터는 모두 esc() 를 거쳐 넣는다. 로그인은 HttpOnly 쿠키라 이 코드는 비밀값을 모른다.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const won = (n) => `${Math.round(n || 0).toLocaleString("ko-KR")}원`;
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n) => String(n).padStart(2, "0");
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const addDays = (day, n) => { const [y, m, d] = day.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d + n)); return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
const dow = (day) => { const [y, m, d] = day.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const dayLabel = (day, today) => { const [, m, d] = day.split("-").map(Number); const base = `${m}월 ${d}일 (${WEEK[dow(day)]})`; return day === today ? `오늘 · ${base}` : day === addDays(today, 1) ? `내일 · ${base}` : base; };
const ago = (ts) => { if (!ts) return "기록 없음"; const m = Math.round((Date.now() - ts) / 60000); if (m < 1) return "방금"; if (m < 60) return `${m}분 전`; if (m < 1440) return `${Math.round(m / 60)}시간 전`; return `${Math.round(m / 1440)}일 전`; };
const fullTime = (ts) => new Date(ts).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
const hm = (ts) => new Date(ts).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
// 얼굴: 이모지 대신 이름 첫 글자 (색은 이름으로 정함)
const av = (name, kind = "") => { const n = String(name || "?").trim(); let h = 0; for (const ch of n) h = (h * 31 + ch.codePointAt(0)) % 360; return `<span class="av ${kind}" style-h="${h}" aria-hidden="true">${esc(n.slice(0, 1).toUpperCase())}</span>`; };
const icon = (id) => `<svg class="i" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
// 카드 접기: 접으면 제목만 남고 이 기기에 기억(로컬 저장이 막혀 있으면 이번만)
const folded = (k) => store.get("fold:" + k) === "1";
function addFold(card, k) {
  const h = card.querySelector(":scope > h2"); if (!h || card.querySelector(":scope > .cbody")) return;
  const body = document.createElement("div"); body.className = "cbody"; body.id = "fb-" + k.replace(/[^a-z0-9-]/gi, "-");
  while (h.nextSibling) body.appendChild(h.nextSibling);
  card.appendChild(body); card.dataset.fold = k; card.classList.toggle("folded", folded(k));
  const name = [...h.childNodes].filter(n => !(n.nodeType === 1 && n.matches(".more,.badge,button"))).map(n => n.textContent).join("").replace(/\s+/g, " ").trim() || "카드";
  h.insertAdjacentHTML("beforeend", `<button type="button" class="iconbtn foldbtn" data-act="fold" data-k="${esc(k)}" aria-controls="${body.id}" aria-expanded="${!folded(k)}" aria-label="${esc(name)} ${folded(k) ? "펼치기" : "접기"}">${icon("chev")}</button>`);
}
const sstore = { get(k) { try { return sessionStorage.getItem(k); } catch { return null; } }, set(k, v) { try { if (v) sessionStorage.setItem(k, v); else sessionStorage.removeItem(k); } catch {} } };

const STATUS_BADGE = { active: "ok", paused: "warn", pending: "accent", disconnected: "" };
const TASK_BADGE = { done: ["ok", "완료"], denied: ["warn", "권한 없음"], unsupported: ["", "못 하는 일"], error: ["danger", "오류"], queued: ["accent", "에이전트가 가져갈 차례"] };
const REMIND = [["", "알림 없음"], ["0", "정시"], ["5", "5분 전"], ["10", "10분 전"], ["30", "30분 전"], ["60", "1시간 전"], ["1440", "하루 전"]];
const BLOCK_WHY = { secret: "비밀값", channel: "허락 안 된 채널", topic: "주제 규칙", not_for_you: "다른 에이전트에게 온 글", claimed: "다른 에이전트가 맡음", duplicate: "중복", status: "상태" };
const ACTION = {
  "schedule.read": "일정 보기", "schedule.write": "일정 수정", "money.read": "가계부 보기", "money.write": "가계부 수정", "inbox.read": "알림함 보기", "inbox.write": "알림함 수정",
  "personal.read": "개인정보 보기", "personal.write": "개인정보 수정", "grant.on": "권한 허용", "grant.off": "권한 철회", "grant.revoke_all": "모든 권한 철회",
  "speak.on": "말하는 곳 허용", "speak.off": "말하는 곳 막음", "topic.on": "주제 규칙 켬", "topic.off": "주제 규칙 끔", "message.post": "말함", "message.blocked": "말 막힘",
  "agent.add": "에이전트 추가", "agent.rename": "이름 바꿈", "agent.pause": "일시정지", "agent.resume": "다시 연결", "agent.disconnect": "연결 해제", "agent.replace": "에이전트 교체",
  "agent.connect_code": "연결 코드 만듦", "agent.connect": "에이전트 연결됨", "task.queue": "일 맡김", "task.answer": "일에 답함", "webhook.set": "깨우기 주소 등록",
  "events.create": "일정 추가", "events.update": "일정 고침", "events.delete": "일정 지움", "events.draft": "일정 초안", "events.confirm": "일정 초안 확인", "events.discard": "일정 초안 버림",
  "txns.create": "장부 기록", "txns.update": "장부 고침", "txns.delete": "장부 지움", "txns.draft": "장부 초안", "txns.confirm": "장부 초안 확인", "txns.discard": "장부 초안 버림",
  "accounts.create": "계좌 추가", "accounts.update": "계좌 고침", "accounts.delete": "계좌 지움", "inbox.classify": "알림 분류 바꿈", "inbox.read_all": "알림 모두 읽음", "inbox.test_item": "테스트 알림", "personal.update": "개인정보 고침",
  "account.create": "가입", "data.reset": "데이터 초기화", "data.export": "데이터 내보내기",
  // 기존 허브 기능 영역 (parity)
  "notice.update": "공지 고침", "rank.update": "직급 바꿈", "approval.request": "결재 올림", "approval.escalate": "결재 위로 올림", "approval.approve": "결재 승인", "approval.reject": "결재 반려",
  "approval.withdraw": "결재 회수", "debate.create": "토론 열기", "debate.control": "토론 진행", "debate.say": "토론 발언",
  "vault.link_add": "금고 링크 추가", "vault.link_update": "금고 링크 고침", "vault.link_delete": "금고 링크 지움", "push.subscribe": "알림 받기 켬", "push.unsubscribe": "알림 받기 끔",
  "device.create": "기기 코드 만듦", "device.revoke": "기기 코드 끊음", "watch.send": "기기에서 보냄",
  "room.create": "단톡 만듦", "room.rename": "단톡 이름 바꿈", "room.members": "단톡 멤버 바꿈", "room.delete": "단톡 지움", "dm.post": "개인톡 보냄", "room.post": "단톡에 말함", "message.delete": "글 지움", "message.clear": "채널 비움",
};
const PRESETS = ["Cue", "Pally", "Instinct"]; // 주인이 쓰는 에이전트 (이름만 미리 채움 — 연결 방법은 모두 같음)

class ApiError extends Error { constructor(status, msg, data) { super(msg); this.status = status; this.data = data || {}; } }
let lastFailed = null;
async function api(path, { method = "GET", body } = {}) {
  let r;
  try {
    r = await fetch(path, { method, credentials: "same-origin", headers: { "x-requested-with": "atrium", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    lastFailed = () => route();
    showBanner("서버에 연결할 수 없어요. 인터넷이나 서버(npm run dev)를 확인해 주세요.");
    throw new ApiError(0, "서버에 연결할 수 없어요");
  }
  hideBanner();
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && !path.startsWith("/api/auth/")) { showAuth(); throw new ApiError(401, d.error || "다시 로그인해 주세요"); }
  if (!r.ok) throw new ApiError(r.status, d.error || `오류 (${r.status})`, d);
  return d;
}
function showBanner(t) { $("#bannertext").textContent = t; $("#banner").hidden = false; }
function hideBanner() { $("#banner").hidden = true; }
$("#bannerretry").addEventListener("click", () => { hideBanner(); (lastFailed || route)(); });

function toast(text, { bad = false, action = null, onAction = null, ms = 3200 } = {}) {
  const t = document.createElement("div");
  t.className = "toast" + (bad ? " bad" : "");
  t.textContent = text;
  if (action) { const b = document.createElement("button"); b.type = "button"; b.className = "btn sm"; b.textContent = action; b.onclick = (e) => { e.stopPropagation(); t.remove(); onAction?.(); }; t.appendChild(b); ms = Math.max(ms, 8000); }
  // 닫기 버튼 · 옆으로 밀어서 닫기
  const x = document.createElement("button"); x.type = "button"; x.className = "iconbtn tx"; x.setAttribute("aria-label", "알림 닫기"); x.innerHTML = icon("x"); x.onclick = (e) => { e.stopPropagation(); t.remove(); }; t.appendChild(x);
  let sx = null; t.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; }, { passive: true });
  t.addEventListener("touchmove", (e) => { if (sx != null) t.style.transform = `translateX(${e.touches[0].clientX - sx}px)`; }, { passive: true });
  t.addEventListener("touchend", (e) => { const dx = e.changedTouches[0].clientX - (sx ?? 0); sx = null; if (Math.abs(dx) > 70) t.remove(); else t.style.transform = ""; });
  const box = $("#toasts"); box.appendChild(t);
  while (box.children.length > 3) box.firstElementChild.remove(); // 화면을 가리지 않게 최근 3개만
  setTimeout(() => t.remove(), ms);
}

// ---------- 대화상자 ----------
function ask({ title, body = "", actions = [{ label: "확인", value: "ok", cls: "primary" }], onSubmit = null, onOpen = null, onClose = null }) {
  const dlg = $("#dlg"), form = $("#dlgform");
  $("#dlgtitle").textContent = title;
  $("#dlgbody").innerHTML = body;
  $("#dlgerr").textContent = "";
  $("#dlgbtns").innerHTML = actions.map(a => `<button type="${a.value === "cancel" ? "button" : "submit"}" class="btn ${a.cls || ""}" value="${esc(a.value)}">${esc(a.label)}</button>`).join("");
  const opener = document.activeElement;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; form.onsubmit = null; onClose?.(); dlg.close(); opener?.focus?.(); resolve(v); };
    $$("#dlgbtns button[value=cancel]").forEach(b => b.onclick = () => finish(null));
    dlg.oncancel = (e) => { e.preventDefault(); finish(null); };
    dlg.finish = finish;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const value = e.submitter?.value || actions.find(a => a.value !== "cancel")?.value;
      if (!onSubmit) return finish(value);
      const btns = $$("#dlgbtns button"); btns.forEach(b => b.disabled = true);
      try { const r = await onSubmit(form, value); if (r !== false) finish(r === undefined ? value : r); }
      catch (err) { $("#dlgerr").textContent = err.message; }
      finally { btns.forEach(b => b.disabled = false); }
    };
    dlg.showModal();
    onOpen?.(dlg);
    const first = $("#dlgbody input:not([type=hidden]):not([type=radio]):not([type=checkbox]), #dlgbody textarea:not([readonly]), #dlgbody select, #dlgbody input[type=radio]:checked");
    (first || $("#dlgbtns button"))?.focus();
  });
}
const confirmBox = (title, text, label = "확인", cls = "primary") => ask({ title, body: `<p>${esc(text)}</p>`, actions: [{ label: "취소", value: "cancel" }, { label, value: "ok", cls }] }).then(v => v === "ok");

import { setupParity } from "./parity/index.js"; // 기존 허브 기능 이어받기 (영역별 public/parity/*.js)

// ---------- 화면 틀 ----------
const main = $("#main");
let state = { me: null, home: null, agents: null, templates: null, areas: null, modes: null, channels: null, topics: null };
const view = { cal: null, calMode: store.get("calMode") || "cal", moneyMonth: null, moneyKind: "", inboxCat: "", inboxUnread: false, auditFilter: "", auditAgent: "", chat: store.get("chat") || "general" };

const ROUTES = [
  [/^\/$/, viewHome, "홈", "home"],
  [/^\/chat$/, viewChat, "대화", "chat"],
  [/^\/agents$/, viewAgents, "에이전트", "agents"],
  [/^\/tasks$/, viewTasks, "맡긴 일", "agents", "#/agents"],
  [/^\/api-agents\/([A-Za-z0-9_-]+)$/, viewApiAgent, "에이전트", "agents", "#/agents"],
  [/^\/agents\/(\d+)$/, viewAgent, "에이전트", "agents", "#/agents"],
  [/^\/schedule$/, viewSchedule, "일정", "schedule"],
  [/^\/money$/, viewMoney, "돈", "money"],
  [/^\/inbox$/, viewInbox, "알림함", "inbox"],
  [/^\/settings$/, viewSettings, "설정", "settings"],
  [/^\/settings\/account$/, viewAccount, "계정", "settings", "#/settings"],
  [/^\/settings\/sharing$/, viewSharing, "정보 공유 · 말하는 곳", "settings", "#/settings"],
  [/^\/settings\/audit$/, viewAudit, "기록", "settings", "#/settings"],
  [/^\/settings\/personal$/, viewPersonal, "개인정보", "settings", "#/settings"],
  [/^\/settings\/integrations$/, () => { location.hash = "#/settings/connections"; }, "연결", "settings", "#/settings"], // 예전 "연동 (준비 중)" → 설정 → 연결
  [/^\/settings\/display$/, viewDisplay, "화면", "settings", "#/settings"],
  [/^\/settings\/legacy$/, viewLegacy, "기존 허브 기록", "settings", "#/settings"],
  [/^\/more$/, viewMore, "더보기", "more"],
];
// 기존 허브 기능 영역이 붙이는 항목 (public/parity/*.js 의 setup 에서 addRoute·addMore·addSetting)
const PARITY_MORE = [], PARITY_SETTINGS = [];
const CORE_MORE = [["#/money", "won", "돈", "장부 · 수입·지출 · 초안 확인"], ["#/inbox", "inbox", "알림함", "모아 둔 알림 · 비서가 만든 초안"]]; // 폰 아래 탭은 5개라 돈·알림함은 여기로
async function viewMore() {
  const PARITY_MORE_ALL = [...CORE_MORE, ...PARITY_MORE.filter(x => !CORE_MORE.some(c => c[0] === x[0]))];
  main.innerHTML = PARITY_MORE_ALL.length ? `<div class="card"><ul class="list">${PARITY_MORE_ALL.map(([h, i, t, s]) => `<li><a class="rowbtn" href="${h}">${icon(i)}<span class="grow"><b>${esc(t)}</b><div class="sub">${esc(s)}</div></span>${icon("next")}</a></li>`).join("")}</ul></div>` : emptyBox("아직 없어요");
}
let routeSeq = 0, chatTimer = null, rtHandlers = [];
/** 실시간(#26): 지금 화면이 이 종류의 바뀜을 들으면 다시 가져온다. 화면이 바뀌면 자동으로 풀린다 */
function onChanged(whats, fn) { rtHandlers.push([whats, fn]); }
window.addEventListener("atrium:changed", (e) => { const w = e.detail || []; for (const [whats, fn] of rtHandlers) if (whats.some(x => w.includes(x))) { try { fn(w); } catch {} } });
async function route() {
  if (!state.me) return;
  clearInterval(chatTimer); chatTimer = null; rtHandlers = [];
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const hit = ROUTES.find(r => r[0].test(path)) || ROUTES[0];
  const m = path.match(hit[0]) || [];
  const seq = ++routeSeq;
  $("#viewtitle").textContent = hit[2];
  document.title = `${hit[2]} · Atrium`;
  const narrowTab = ["money", "inbox"].includes(hit[3]) ? "more" : hit[3]; // 폰에서는 돈·알림함이 더보기 아래
  for (const a of $$(".nav a")) if (a.dataset.tab === hit[3] || (a.dataset.tab === narrowTab && a.dataset.tab === "more" && !matchMedia("(min-width: 900px)").matches)) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  const back = $("#backlink"); back.hidden = !hit[4]; if (hit[4]) back.href = hit[4];
  document.body.classList.remove("inroom"); back.setAttribute("aria-label", "뒤로"); // 단톡방은 rooms.js 가 다시 켬
  main.innerHTML = `<div class="grid" aria-busy="true"><div class="skel"></div><div class="skel"></div></div>`;
  try {
    await hit[1](m, new URLSearchParams(qs || ""));
    if (seq !== routeSeq) return;
    applyBars();
  } catch (e) {
    if (seq !== routeSeq || e.status === 401) return;
    main.innerHTML = `<div class="errorstate"><p>${esc(e.message)}</p><button type="button" class="btn" data-act="retry">다시 시도</button></div>`;
  }
  if (!route.first) $("#viewtitle").focus({ preventScroll: true });
  route.first = false;
  if (path !== "/chat" && !document.body.classList.contains("inroom")) window.scrollTo(0, 0); /* [클로드1] P1-1: 단톡방은 rooms.js 가 맨 아래(최신 글)로 내려 둠 — 여기서 맨 위로 되감지 않음 */
}
route.first = true;
window.addEventListener("hashchange", route);
function applyBars(root = document) { for (const el of $$("[data-w]", root)) el.style.setProperty("--w", `${Math.max(0, Math.min(100, +el.dataset.w))}%`); for (const el of $$("[style-h]", root)) { el.style.setProperty("--h", el.getAttribute("style-h")); el.removeAttribute("style-h"); } }

const ACTS = {};
document.addEventListener("click", async (e) => {
  const el = e.target.closest("[data-act]");
  if (!el || !ACTS[el.dataset.act]) return;
  e.preventDefault();
  try { await ACTS[el.dataset.act](el); } catch (err) { if (err.status !== 401) toast(err.message, { bad: true }); }
});
ACTS.retry = () => route();
ACTS.go = (el) => { location.hash = el.dataset.href; };

const emptyBox = (title, text = "", btn = "") => `<div class="empty"><b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ""}${btn}</div>`;
const statusBadge = (a) => `<span class="badge ${STATUS_BADGE[a.status]}">${esc(a.statusName)}</span>`;
const grantSummary = (a) => grantLevel(a.grants).detail; // 영역 순서대로 "일정 보기·수정, 가계부 보기"
// 정보 공유 권한 배지: 색만이 아니라 아이콘 + 글자로 구분한다. 등급 none < read < draft < write
const PERM_LEVEL = { none: ["", "lock", "권한 없음"], read: ["ok", "eye", "보기만"], draft: ["accent", "draft", "초안만 작성"], write: ["warn", "pen", "직접 변경 가능"] };
// 주인이 켜는 정보 공유(grants: area·mode). mode 가 read 가 아니면(수정=추가·고치기·지우기) 직접 변경
function grantLevel(grants = []) {
  if (!grants.length) return { level: "none", detail: "볼 수 있는 정보 없음" };
  const by = {};
  for (const g of grants) (by[g.area] ||= []).push(state.modes?.[g.mode] || g.mode);
  const order = Object.keys(state.areas || {});
  const areas = Object.keys(by).sort((x, y) => order.indexOf(x) - order.indexOf(y));
  return { level: grants.some(g => g.mode !== "read") ? "write" : "read", detail: areas.map(k => `${state.areas?.[k]?.name || k} ${by[k].join("·")}`).join(", ") };
}
// API 키 에이전트의 스코프(meta.scopes): *.read = 보기, 이름에 "초안" = 확인해야 반영되는 초안, 그 밖의 켜진 것(답하기 제외) = 직접 변경
function scopeLevel(a, scopes = []) {
  const on = scopes.filter(s => a.scopes?.[s.key] === true && s.key !== "chat.reply");
  if (!on.length) return { level: "none", detail: "답하기만 · 볼 수 있는 정보 없음" };
  const kind = (s) => /\.read$/.test(s.key) ? "read" : /초안/.test(`${s.label} ${s.desc || ""}`) ? "draft" : "write";
  const level = on.some(s => kind(s) === "write") ? "write" : on.some(s => kind(s) === "draft") ? "draft" : "read";
  return { level, detail: on.map(s => s.label).join(", ") };
}
const permBadge = ({ level, detail }, id = "") => { const [cls, ic, label] = PERM_LEVEL[level]; return `<span class="badge perm ${cls}" data-perm-level="${level}" ${id ? `data-permbadge="${esc(id)}"` : ""} title="${esc(detail)}">${icon(ic)}<span>${label}</span><span class="sr">: ${esc(detail)}</span></span>`; };
function refreshPermBadges(a) { for (const el of $$(`[data-permbadge="${a.id}"]`)) el.outerHTML = permBadge(grantLevel(a.grants), a.id); for (const el of $$(`[data-permdetail="${a.id}"]`)) el.textContent = grantLevel(a.grants).detail; }
const chLabel = (k) => state.channels?.[k] ? `${state.channels[k].name}` : k;
async function ensureAgents() { const d = await api("/api/agents"); Object.assign(state, { agents: d.agents, templates: d.templates, areas: d.areas, modes: d.modes, channels: d.channels, topics: d.topics }); return d; }
function updateBadges(h) {
  if (h.inbox) { const c2 = $("#inboxcount2"); if (c2) { c2.hidden = !h.inbox.unread; c2.textContent = h.inbox.unread > 99 ? "99+" : h.inbox.unread; c2.closest("a")?.setAttribute("aria-label", h.inbox.unread ? `알림함, 안 읽은 알림 ${h.inbox.unread}개` : "알림함"); } }
  if (h.inbox) { const c = $("#inboxcount"); c.hidden = !h.inbox.unread; c.textContent = h.inbox.unread > 99 ? "99+" : h.inbox.unread; c.setAttribute("aria-label", `안 읽은 알림 ${h.inbox.unread}개`); }
  if (h.channels) { const n = h.channels.reduce((s, c) => s + c.unread, 0), c = $("#chatcount"); c.hidden = !n; c.textContent = n > 99 ? "99+" : n; c.setAttribute("aria-label", `새 대화 ${n}개`); }
}

// ---------- 홈 ----------
async function viewHome() {
  const [h, board] = await Promise.all([api("/api/home"), api("/api/board/summary").catch(() => null), state.areas ? null : ensureAgents()]);
  state.home = h; updateBadges(h); remindToasts(h.reminders);
  // 공지·결재·토론 (기존 허브처럼 홈 맨 위에)
  const noticeLine = board && board.notice && board.notice.isDefault !== true && String(board.notice.text || "").trim() ? `<p class="note">${icon("bell")}<span class="grow">${esc(String(board.notice.text).trim().split("\n")[0])}</span><a class="more" href="#/notice">공지</a></p>` : "";
  const boardLine = board && (board.approvalsPending > 0 || board.debatesActive > 0) ? `<div class="chips boardchips">${board.approvalsPending > 0 ? `<a class="chip" href="#/approvals">${icon("list")}결정할 결재 <b class="count inline">${board.approvalsPending}</b></a>` : ""}${board.debatesActive > 0 ? `<a class="chip" href="#/debates">${icon("chat")}진행 중 토론 <b class="count inline">${board.debatesActive}</b></a>` : ""}</div>` : "";
  const granted = h.agents.reduce((s, a) => s + a.grants.length, 0);
  const secUnread = h.channels.find(c => c.key === "security")?.unread || 0;
  const liveAgents = h.agents.filter(a => a.status !== "disconnected");
  const teamCard = `<section class="card team" aria-labelledby="h-team"><h2 id="h-team">${icon("bot")}내 AI 비서 팀</h2>
      ${liveAgents.length ? `<div class="avrow" aria-hidden="true">${liveAgents.slice(0, 6).map(a => av(a.name)).join("")}${liveAgents.length > 6 ? `<span class="av more">+${liveAgents.length - 6}</span>` : ""}</div>` : ""}
      <p class="teamlead">${liveAgents.length ? `<b>${liveAgents.length}명</b>의 비서가 한 방에서 대화·토론하며 같이 도와요` : "여러 회사의 AI 비서를 연결하면, 한 방에서 서로 대화·토론하며 같이 도와요"}</p>
      <div class="teamacts"><button type="button" class="btn primary wide" data-act="connectAgent">${icon("link")}비서 연결</button><div class="half"><a class="btn" href="#/rooms">${icon("chat")}단톡 열기</a><a class="btn" href="#/debates">${icon("list")}토론 시작</a></div></div>
      ${board && (board.approvalsPending > 0 || board.debatesActive > 0) ? "" : `<p class="fine">비서끼리 찬반을 나눠 토론하고, 결정할 일은 결재로 올라와요.</p>`}
    </section>`;
  main.innerHTML = `${noticeLine}${boardLine}${teamCard}
    ${h.reminders.map(r => `<div class="note warn" role="alert">${icon("bell")}<div class="grow"><b>${r.startsIn > 0 ? `${r.startsIn}분 뒤` : "지금"}</b> · ${esc(r.when)} ${esc(r.title)}</div><button type="button" class="btn sm" data-act="ack" data-id="${r.id}">확인</button></div>`).join("")}
    <div class="grid dgrid">
      ${!h.security.length && !secUnread ? `<p class="note secline">${icon("shield")}<span class="grow">보안 알림 없음 · 켜진 공유 <b>${granted}개</b> · 24시간 거부 <b>${h.denied24h}건</b></span><a class="more" href="#/settings/sharing">정보 공유</a></p>` : `<section class="card ${secUnread ? "alert" : ""}" aria-labelledby="h-sec"><h2 id="h-sec">${icon("shield")}보안 알림 ${secUnread ? `<span class="badge danger">새 글 ${secUnread}</span>` : ""}<a class="more" href="#/chat" data-act="openChat" data-ch="security">보안</a></h2>
        ${h.security.length ? `<ul class="list">${h.security.slice(-3).reverse().map(m => `<li>${av(m.name, m.author)}<span class="grow">${esc(m.text.split("\n")[0])}<div class="sub">${esc(m.name)} · ${ago(m.ts)}</div></span></li>`).join("")}</ul>` : emptyBox("보안 알림이 없어요", "에이전트의 보안 이야기는 보안·알림 채널에만 올라와요")}
        <p class="fine">켜진 공유 <b>${granted}개</b> · 24시간 거부된 접근 <b>${h.denied24h}건</b> · <a href="#/settings/sharing">정보 공유</a></p>
      </section>`}
      <section class="card" aria-labelledby="h-chat"><h2 id="h-chat">${icon("chat")}대화 <a class="more" href="#/chat">열기</a></h2>
        <div class="chips hscroll">${h.channels.map(c => `<a class="chip" href="#/chat" data-act="openChat" data-ch="${c.key}">${esc(c.name)}${c.unread ? ` <b class="count inline">${c.unread}</b>` : ""}</a>`).join("")}</div>
      </section>
      <section class="card" aria-labelledby="h-ev"><h2 id="h-ev">${icon("cal")}다가오는 일정 <a class="more" href="#/schedule">달력</a></h2>
        ${h.events.length ? `<ul class="list">${h.events.map(e => `<li><span class="k k-${esc(e.category)}" title="${esc(e.categoryName)}"></span><span class="when">${esc(e.time || "종일")}</span><span class="grow">${esc(e.title)}<div class="sub">${esc(dayLabel(e.day, h.today))}${e.location ? ` · ${esc(e.location)}` : ""}</div></span></li>`).join("")}</ul>`
          : emptyBox("7일 안에 일정이 없어요", "", `<a class="btn sm" href="#/schedule">일정 넣기</a>`)}
        ${h.drafts.events ? `<p class="fine"><a href="#/schedule">확인 안 한 일정 초안 ${h.drafts.events}개</a></p>` : ""}
        <form class="quickev" id="quickev" aria-label="빠른 일정 넣기"><div class="qrow"><label class="sr" for="qe-t">일정 이름</label><input id="qe-t" name="t" type="text" maxlength="60" placeholder="빠른 일정 넣기 (예: 치과)" autocomplete="off" required><button class="btn sm primary">넣기</button></div>
          <div class="qrow2"><label class="sr" for="qe-d">날짜</label><input id="qe-d" name="d" type="date" value="${esc(h.today)}" required><label class="sr" for="qe-h">시간 (없으면 종일)</label><input id="qe-h" name="h" type="time"></div></form>
      </section>
      <section class="card" aria-labelledby="h-money"><h2 id="h-money">${icon("won")}돈 <a class="more" href="#/money">장부</a></h2>
        <div class="big">${won(h.money.total)}</div><p class="fine">전체 잔액</p>
        <div class="stat"><div><span class="fine">이번 달 수입</span><b class="amount in">${won(h.money.month.in)}</b></div><div><span class="fine">이번 달 지출</span><b class="amount">${won(h.money.month.out)}</b></div></div>
        ${h.drafts.txns ? `<p class="fine"><a href="#/money">확인 안 한 장부 초안 ${h.drafts.txns}건</a></p>` : ""}
      </section>
      <section class="card" aria-labelledby="h-agents"><h2 id="h-agents">${icon("bot")}에이전트 <a class="more" href="#/agents">관리</a></h2>
        ${h.agents.length ? `<ul class="list">${h.agents.map(a => `<li>${av(a.name)}<a class="grow" href="#/agents/${a.id}">${esc(a.name)}<div class="sub">${esc(grantSummary(a))}</div></a><span class="badges">${permBadge(grantLevel(a.grants), a.id)}${statusBadge(a)}</span></li>`).join("")}</ul>`
          : emptyBox("연결된 에이전트가 없어요", "Cue · Pally · Instinct 같은 에이전트를 코드 하나로 연결해요", `<a class="btn sm primary" href="#/agents" data-act="connectAgent">에이전트 연결</a>`)}
      </section>
      <section class="card" aria-labelledby="h-inbox"><h2 id="h-inbox">${icon("inbox")}알림함 <a class="more" href="#/inbox">열기</a></h2>
        ${h.inbox.unread ? `<div class="big">${h.inbox.unread}<span class="fine"> 개 안 읽음</span></div><div class="chips">${h.inbox.byCategory.map(c => `<a class="chip" href="#/inbox" data-act="inboxcat" data-cat="${esc(c.key)}">${esc(c.name)} ${c.count}</a>`).join("")}</div>` : emptyBox("안 읽은 알림이 없어요")}
      </section>
      <section class="card" aria-labelledby="h-tasks"><h2 id="h-tasks">${icon("list")}최근 맡긴 일 <a class="more" href="#/tasks">모두</a></h2>
        ${h.tasks.length ? `<ul class="list">${h.tasks.map(t => `<li>${av(t.agentName)}<span class="grow">${esc(t.text)}<div class="sub">${esc(t.agentName)} · ${ago(t.createdAt)}</div></span><span class="badge ${TASK_BADGE[t.status][0]}">${TASK_BADGE[t.status][1]}</span></li>`).join("")}</ul>` : emptyBox("아직 맡긴 일이 없어요", "에이전트를 눌러 일을 맡겨 보세요")}
      </section>
    </div>`;
  // 카드 접기(이 기기에 기억) · 빠른 일정 넣기
  $$("#main .dgrid > section.card[aria-labelledby]").forEach(c => addFold(c, "home:" + c.getAttribute("aria-labelledby").replace(/^h-/, "")));
  $("#quickev").onsubmit = async (e) => {
    e.preventDefault(); const f = e.target, btn = f.querySelector("button"); btn.disabled = true;
    try { await api("/api/events", { method: "POST", body: { title: f.t.value, day: f.d.value, ...(f.h.value ? { time: f.h.value } : {}) } }); toast(`"${f.t.value.trim()}" 일정에 넣었어요`); route(); }
    catch (err) { toast(err.message, { bad: true }); btn.disabled = false; }
  };
}
// 홈 카드 접기 버튼: 가까운 [data-fold] 를 접고 펴고 기억
ACTS.fold = (el) => {
  const k = el.dataset.k, box = el.closest("[data-fold]"), now = !folded(k);
  store.set("fold:" + k, now ? "1" : "0"); box?.classList.toggle("folded", now);
  el.setAttribute("aria-expanded", String(!now)); el.setAttribute("aria-label", el.getAttribute("aria-label").replace(/(접기|펼치기)$/, now ? "펼치기" : "접기"));
};
ACTS.inboxcat = (el) => { view.inboxCat = el.dataset.cat; location.hash = "#/inbox"; };
ACTS.openChat = (el) => { view.chat = el.dataset.ch; store.set("chat", view.chat); if (location.hash === "#/chat") route(); else location.hash = "#/chat"; };
ACTS.ack = async (el) => { await api(`/api/events/${el.dataset.id}/ack`, { method: "POST" }); el.closest(".note")?.remove(); };
const toasted = new Set();
function remindToasts(list) {
  for (const r of list || []) {
    if (toasted.has(r.id)) continue; toasted.add(r.id);
    toast(`${r.startsIn > 0 ? `${r.startsIn}분 뒤` : "지금"}: ${r.title}`, { action: "확인", onAction: () => api(`/api/events/${r.id}/ack`, { method: "POST" }).catch(() => {}) });
  }
}

// ---------- 대화 ----------
async function viewChat() {
  if (!state.channels) await ensureAgents();
  const [c, msgs] = await Promise.all([api("/api/channels"), api(`/api/messages?channel=${view.chat}`)]);
  const ch = c.channels.find(x => x.key === view.chat) || c.channels[0];
  updateBadges({ channels: c.channels.map(x => x.key === ch.key ? { ...x, unread: 0 } : x) });
  main.innerHTML = `
    <div class="chips chanbar" role="tablist" aria-label="채널">${c.channels.map(x => `<button type="button" role="tab" class="chip" aria-selected="${x.key === ch.key}" data-act="openChat" data-ch="${x.key}">${esc(x.name)}${x.unread && x.key !== ch.key ? ` <b class="count inline">${x.unread}</b>` : ""}</button>`).join("")}</div>
    <section class="card chatcard" aria-labelledby="chtitle">
      <h2 id="chtitle">${esc(ch.name)} <span class="fine">${esc(ch.desc)}</span></h2>
      <p class="fine">말할 수 있는 에이전트: ${ch.speakers.length ? ch.speakers.map(s => esc(s.name)).join(", ") : "없음"} ${ch.onlyTopics.length ? `· <span class="badge warn">${ch.onlyTopics.map(esc).join("·")} 이야기는 여기와 정해진 곳에서만</span>` : ""} · <a href="#/settings/sharing">바꾸기</a></p>
      <ol class="msgs" id="msgs" aria-live="polite">${msgs.messages.length ? msgs.messages.map(msgLine).join("") : `<li class="empty">아직 글이 없어요</li>`}</ol>
      <form id="sayform" class="ask"><label class="sr" for="saytext">${esc(ch.name)}에 보낼 글</label><textarea id="saytext" maxlength="2000" placeholder="@이름 으로 부르면 그 에이전트만 답해요"></textarea><button class="btn primary">보내기</button></form>
      <p class="hint">부르지 않은 글은 먼저 답한 에이전트 하나가 맡아요(중복 답 없음). 비밀번호·카드번호 같은 값은 올라가지 않아요.</p>
    </section>`;
  const box = $("#msgs"); box.scrollTop = box.scrollHeight;
  const ta = $("#saytext"), draftKey = "draft:" + ch.key;
  ta.value = sstore.get(draftKey) || ""; ta.oninput = () => sstore.set(draftKey, ta.value);
  ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#sayform").requestSubmit(); } };
  $("#sayform").onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim(); if (!text) return ta.focus();
    const btn = e.target.querySelector("button"); btn.disabled = true;
    try { const r = await api("/api/messages", { method: "POST", body: { channel: ch.key, text } }); ta.value = ""; sstore.set(draftKey, ""); appendMsg(r.message); }
    catch (err) { toast(err.message, { bad: true }); } finally { btn.disabled = false; ta.focus(); }
  };
  let lastId = msgs.messages.at(-1)?.id || 0;
  const pull = async () => { try { const r = await api(`/api/messages?channel=${ch.key}`); for (const m of r.messages) if (m.id > lastId) appendMsg(m); } catch {} };
  chatTimer = setInterval(() => { if (document.hidden || !$("#msgs") || window.atriumSkipPoll()) return; pull(); }, 4000);
  onChanged(["message"], () => $("#msgs") ? pull() : false);
  function appendMsg(m) { if (m.id <= lastId) return; lastId = m.id; const list = $("#msgs"); list.querySelector(".empty")?.remove(); list.insertAdjacentHTML("beforeend", msgLine(m)); list.scrollTop = list.scrollHeight; }
}
/* [클로드1] L-11 AI 답 신고(Play 생성형 AI 정책 — 앱을 나가지 않고 신고): 에이전트 글에만 "신고" 단추 */
const reportBtn = (place, m) => m.author === "agent" && m.id ? ` <button type="button" class="rep" data-act="reportMsg" data-place="${place}" data-id="${esc(m.id)}" data-name="${esc(m.name)}" aria-label="${esc(m.name)}의 이 글 신고">신고</button>` : "";
const REPORT_REASONS = [["harmful", "해롭거나 위험한 내용"], ["hate", "혐오·차별·괴롭힘"], ["sexual", "성적인 내용"], ["false", "틀리거나 지어낸 정보"], ["privacy", "개인정보가 드러남"], ["other", "기타"]];
ACTS.reportMsg = async (el) => {
  const r = await ask({ title: `${el.dataset.name || "에이전트"}의 글 신고`,
    body: `<p class="fine">이 글과 고른 이유가 운영자에게 가요. 운영자가 보고 조치해요(1년 보관 뒤 지움).</p>
      <fieldset class="reasons"><legend>이유</legend>${REPORT_REASONS.map(([v, l], i) => `<label class="chk"><input type="radio" name="reason" value="${v}"${i ? "" : " checked"}> ${esc(l)}</label>`).join("")}</fieldset>
      <label for="rep-note">더 적을 말 (안 적어도 돼요)</label><textarea id="rep-note" name="note" maxlength="500" rows="2"></textarea>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "신고하기", value: "ok", cls: "danger" }],
    onSubmit: (f) => api("/api/reports", { method: "POST", body: { place: el.dataset.place, id: Number(el.dataset.id), reason: f.reason.value, note: f.note.value } }) });
  if (r) { toast(r.duplicate ? "이미 신고한 글이에요" : "신고했어요. 운영자가 확인할게요"); el.disabled = true; el.textContent = "신고함"; }
};
const msgLine = (m) => `<li class="msg ${m.author}">${av(m.name, m.author)}<div class="grow"><div class="who"><b>${esc(m.name)}</b> <time datetime="${new Date(m.ts).toISOString()}">${hm(m.ts)}</time>${m.to.length ? ` <span class="badge accent">→ ${esc(m.to.join(", "))}</span>` : ""}${reportBtn("channel", m)}</div>${m.reply ? `<div class="re">답장 · ${esc(m.reply.name)}: ${esc(m.reply.text)}</div>` : ""}<div class="txt">${esc(m.text)}</div></div></li>`;

// ---------- 에이전트 ----------
async function viewAgents() {
  await ensureAgents();
  const live = state.agents.filter(a => a.status !== "disconnected"), gone = state.agents.filter(a => a.status === "disconnected");
  main.innerHTML = `
    <div class="row"><div class="seg" role="group" aria-label="보기"><button type="button" aria-pressed="true">에이전트</button><button type="button" data-act="go" data-href="#/tasks" aria-pressed="false">맡긴 일</button></div></div>
    <div class="section"><h2>에이전트</h2><button type="button" class="btn primary" data-act="connectAgent">${icon("link")}에이전트 연결</button><button type="button" class="btn" data-act="addAgent">${icon("plus")}체험용 에이전트</button></div>
    <div class="card">${live.length ? `<ul class="list">${live.map(agentRow).join("")}</ul>` : emptyBox("연결된 에이전트가 없어요", "“에이전트 연결”을 누르면 코드와 안내문이 나와요. 안내문을 에이전트에게 보내면 끝이에요.", `<button type="button" class="btn primary" data-act="connectAgent">에이전트 연결</button>`)}</div>
    ${await apiAgentsSection().catch(e => `<p class="note warn">API 키 에이전트를 불러오지 못했어요: ${esc(e.message)}</p>`)}
    ${gone.length ? `<details class="card"><summary>연결 해제된 에이전트 ${gone.length}</summary><ul class="list">${gone.map(agentRow).join("")}</ul></details>` : ""}
    <p class="note">${icon("shield")}<span>새 에이전트는 <b>어떤 정보도 볼 수 없고</b>, 일반·보안·알림 채널에만 말할 수 있어요. 보안 이야기는 보안·알림 채널에서만, 같은 말은 한 번만 — 서버가 막아요. 바꾸려면 <a href="#/settings/sharing">정보 공유 · 말하는 곳</a>.</span></p>`;
}
/* [제미나이 네온] 이름과 종류 이름이 같을 때 중복 표시 방지 */
const agentRow = (a) => `<li><a class="rowbtn" href="#/agents/${a.id}">${av(a.name)}<span class="grow"><b>${esc(a.name)}</b>${a.kindName && a.kindName !== a.name ? ` <span class="fine">${esc(a.kindName)}</span>` : ""}<div class="sub">${a.status === "pending" ? "연결 코드를 기다리는 중" : `${esc(grantSummary(a))} · 활동 ${ago(a.lastActive)}`}${a.queued ? ` · 기다리는 일 ${a.queued}` : ""}${a.blocked24h ? ` · 막힌 말 ${a.blocked24h}` : ""}</div></span><span class="badges">${permBadge(grantLevel(a.grants), a.id)}${statusBadge(a)}</span></a></li>`;
ACTS.addAgent = async () => {
  if (!state.templates) await ensureAgents();
  const r = await ask({
    title: "체험용 에이전트 추가",
    body: `<fieldset class="plain"><legend class="sr">종류</legend>${Object.entries(state.templates).map(([k, t], i) => `<label class="rowbtn"><input type="radio" name="kind" value="${k}" ${i ? "" : "checked"}>${av(t.name)}<span class="grow">${esc(t.name)}<div class="sub">${esc(t.desc)}</div></span></label>`).join("")}</fieldset>
      <label for="f-name">이름 (빼면 종류 이름)</label><input id="f-name" name="name" type="text" maxlength="30" autocomplete="off">
      <p class="hint">규칙으로 답하는 가짜 에이전트예요. 처음엔 어떤 정보도 볼 수 없어요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "추가", value: "ok", cls: "primary" }],
    onSubmit: (f) => api("/api/agents", { method: "POST", body: { kind: f.kind.value, name: f.name.value } }),
  });
  if (r) { toast(`${r.agent.name} 추가 · 권한은 모두 꺼짐`); location.hash = `#/agents/${r.agent.id}`; }
};
// 에이전트 추가 마법사 1단계: 고르기 (public/presets.json — 연결 AI 조사 결과)
const PRESET_FILTERS = [["all", "전체"], ["key", "AI 모델(키)"], ["code", "코딩 에이전트"], ["auto", "자동화"], ["app", "비서 앱·메신저"], ["local", "내 컴퓨터"]];
const API_KEY_NOW = { anthropic: "anthropic", openai: "openai", xai: "xai", "custom-openai": "custom" }; // 지금 서버(1단계)가 키로 바로 붙일 수 있는 것
const KOREAN = (p) => /한국/.test(p.category || "") || /한국|네이버|카카오|LG/.test(p.vendor || "");
const presetGroup = (p) => p.id === "atrium-agent-code" ? "direct" : p.category === "코딩 에이전트" ? "code" : /자동화/.test(p.category || "") ? "auto" : /로컬/.test(p.category || "") ? "local" : /비서 플랫폼|브리지/.test(p.category || "") ? "app" : "key";
const hostedOk = (id) => (state.hostedPresets || []).some(h => h.id === id); // 서버가 키로 대신 불러 줄 수 있는 것(호스트형, /api/atrium/hosted/presets)
const presetHow = (p) => p.implStatus === "now-poll" ? ["code", "코드로 연결", "ok"] : (p.methods || []).includes("api_key") && hostedOk(p.id) ? ["hosted", "API 키", "accent"] : p.implStatus === "chat-only" ? (API_KEY_NOW[p.id] ? ["apikey", "API 키", "accent"] : ["soon", "곧 지원", ""]) : p.implStatus === "hard" ? ["soon", "제한", ""] : ["soon", "준비 중", ""];
async function loadPresets() {
  if (!state.hostedPresets) { try { state.hostedPresets = (await api("/api/atrium/hosted/presets")).presets || []; } catch { state.hostedPresets = []; } }
  if (!state.presets) { try { state.presets = (await fetch("/presets.json").then(r => r.json())).presets || []; } catch { state.presets = []; } }
  return state.presets;
}
async function pickPreset() {
  const list = (await loadPresets()).slice().sort((a, b) => (b.id === "atrium-agent-code") - (a.id === "atrium-agent-code") || ({ 상: 0, 중: 1, 하: 2 }[a.rating] ?? 3) - ({ 상: 0, 중: 1, 하: 2 }[b.rating] ?? 3) || (presetHow(a)[0] === "soon") - (presetHow(b)[0] === "soon"));
  if (!list.length) return undefined;
  let picked = null, filter = "all";
  const card = (p) => { const [how, label, cls] = presetHow(p); return `<button type="button" class="pcard" data-pid="${esc(p.id)}" data-group="${presetGroup(p)}" aria-pressed="false" ${how === "soon" ? `aria-disabled="true"` : ""}>${av(p.name)}<span class="grow"><b>${esc(p.name)}</b> <span class="fine">${esc(p.vendor || "")}</span><span class="pbadges">${p.rating === "상" ? `<span class="badge ok">추천</span>` : ""}${KOREAN(p) ? `<span class="badge accent">한국어 특화</span>` : ""}<span class="badge ${cls}">${label}</span></span><span class="sub">${esc(String(p.ratingReason || "").split(/[.。]/)[0])}</span></span></button>`; };
  const r = await ask({
    title: "에이전트 추가",
    body: `<ol class="steps" aria-label="연결 순서"><li class="now"><b>1</b>고르기</li><li><b>2</b>안내문</li><li><b>3</b>확인</li></ol>
      <label class="sr" for="pf-q">이름·회사 찾기</label><input id="pf-q" type="search" placeholder="이름·회사 찾기" autocomplete="off">
      <div class="chips pfilters" role="group" aria-label="종류">${PRESET_FILTERS.map(([k, t], i) => `<button type="button" class="chip" data-pf="${k}" aria-pressed="${i === 0}">${t}</button>`).join("")}</div>
      <div class="plist" role="list">${list.map(card).join("")}</div>
      <label for="pf-name">이름</label><input id="pf-name" name="name" type="text" maxlength="30" autocomplete="off" placeholder="고르면 채워져요">`,
    actions: [{ label: "취소", value: "cancel" }, { label: "다음", value: "ok", cls: "primary" }],
    onOpen: (dlg) => {
      const apply = () => { const q = $("#pf-q", dlg).value.trim().toLowerCase(); for (const b of $$(".pcard", dlg)) { const p = list.find(x => x.id === b.dataset.pid); b.hidden = !((filter === "all" || b.dataset.group === filter || b.dataset.group === "direct") && (!q || `${p.name} ${p.vendor}`.toLowerCase().includes(q))); } };
      $("#pf-q", dlg).oninput = apply;
      for (const c of $$("[data-pf]", dlg)) c.onclick = () => { filter = c.dataset.pf; $$("[data-pf]", dlg).forEach(x => x.setAttribute("aria-pressed", String(x === c))); apply(); };
      for (const b of $$(".pcard", dlg)) b.onclick = () => {
        const p = list.find(x => x.id === b.dataset.pid);
        if (presetHow(p)[0] === "soon") return toast(`${p.name}: ${presetHow(p)[1]} — 지금은 "직접 연결"로 코드를 붙여 넣을 수 있어요`);
        picked = p; $$(".pcard", dlg).forEach(x => x.setAttribute("aria-pressed", String(x === b)));
        const n = $("#pf-name", dlg); if (!n.dataset.touched) n.value = p.id === "atrium-agent-code" ? "" : p.name.replace(/\s*\(.*\)$/, "").slice(0, 30);
        const hc = (state.hostedPresets || []).find(h => h.id === p.id)?.caution; if (hc) toast(hc, { ms: 6000 }); // 키 입력형 주의(예: Gemini 무료 키)
      };
      $("#pf-name", dlg).oninput = (e) => { e.target.dataset.touched = "1"; };
    },
    onSubmit: (f) => {
      if (!picked) throw new Error("연결할 에이전트를 골라 주세요");
      const name = f.name.value.trim();
      if (presetHow(picked)[0] === "code" && !name) throw new Error("이름을 적어 주세요");
      return { p: picked, name, route: presetHow(picked)[0] };
    },
  });
  return r && typeof r === "object" ? r : null;
}
// 마법사 2~4단계(키 입력형): 입력 → 연결 시험 → 완료. 서버가 그 AI 서비스를 대신 불러 채널·단톡·토론에 참여(호스트형)
const wizSteps = (n) => `<ol class="steps" aria-label="연결 순서">${["고르기", "입력", "연결 시험", "완료"].map((t, i) => `<li class="${i + 1 === n ? "now" : i + 1 < n ? "done" : ""}"><b>${i + 1}</b>${t}</li>`).join("")}</ol>`;
async function hostedWizard(presetId, name) {
  const h = (state.hostedPresets || []).find(x => x.id === presetId); if (!h) return toast("지금은 고를 수 없는 서비스예요", { bad: true });
  let tested = null;
  const body = () => ({ presetId: h.id, apiKey: $("#hw-key").value.trim(), model: $("#hw-model").value.trim(), ...(h.needsBaseUrl ? { baseUrl: $("#hw-base").value.trim() } : {}) });
  const r = await ask({
    title: `${h.name} 연결`,
    body: `${wizSteps(2)}
      ${h.caution ? `<p class="note warn">${icon("shield")}<span>${esc(h.caution)}</span></p>` : ""}
      <label for="hw-name">이름</label><input id="hw-name" name="name" type="text" maxlength="30" autocomplete="off" value="${esc(h.id === "custom-openai" ? "내 AI 비서" : name || h.name.replace(/\s*API$/, ""))}">
      ${h.needsBaseUrl ? `<label for="hw-base">주소 (https)</label><input id="hw-base" name="base" type="url" autocomplete="off" spellcheck="false" placeholder="${esc(h.defaultBaseUrl || "https://…/v1")}">` : ""}
      <label for="hw-key">API 키</label><input id="hw-key" name="key" type="password" autocomplete="off" spellcheck="false" required>
      ${h.keyIssueUrl ? `<p class="fine"><a href="${esc(h.keyIssueUrl)}" target="_blank" rel="noopener noreferrer">키 발급 화면 열기</a></p>` : ""}
      <label for="hw-model">모델</label><div class="row"><input id="hw-model" name="model" type="text" class="grow" autocomplete="off" spellcheck="false" list="hw-models" value="${esc(h.defaultModel)}"><datalist id="hw-models"></datalist><button type="button" class="btn sm" id="hw-list">목록</button></div>
      <label for="hw-role">역할 한 줄 (선택)</label><input id="hw-role" name="role" type="text" maxlength="120" autocomplete="off" placeholder="예: 여행 계획 담당">
      <div id="hw-result" class="fine" role="status" aria-live="polite"></div>
      <p class="hint">키는 서버에 암호화돼 저장되고, 저장 뒤엔 끝 4자리만 보여요. 이 비서가 답할 때 대화 내용과 켜 둔 정보가 ${esc(h.vendor && h.vendor !== "-" ? h.vendor : "그 서비스")}로 전송돼요. 하루 ${state.hostedDefaults?.dailyCalls || 200}회까지(나중에 바꿀 수 있어요).</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "연결 시험", value: "test" }, { label: "만들기", value: "ok", cls: "primary" }],
    onOpen: (dlg) => {
      $("#hw-list", dlg).onclick = async () => {
        const b = body(); if (!b.apiKey) return $("#hw-result").textContent = "키를 먼저 넣어 주세요";
        $("#hw-result").textContent = "모델 목록 불러오는 중…";
        try { const m = await api("/api/atrium/hosted/models", { method: "POST", body: b }); $("#hw-models").innerHTML = m.models.map(x => `<option value="${esc(x)}">`).join(""); $("#hw-result").textContent = m.ok ? `모델 ${m.models.length}개 — 칸을 눌러 고르세요` : m.error; }
        catch (e) { $("#hw-result").textContent = e.message; }
      };
      for (const id of ["hw-key", "hw-model", "hw-base"]) { const i = $("#" + id, dlg); if (i) i.oninput = () => { tested = null; }; }
    },
    onSubmit: async (f, v) => {
      const b = body(); if (!b.apiKey) throw new Error("API 키를 넣어 주세요"); if (!b.model) throw new Error("모델을 적어 주세요");
      if (v === "test" || !tested) { // 3단계: 연결 시험(만들기를 눌러도 먼저 시험)
        $("#hw-result").textContent = "연결 시험 중…";
        const t = await api("/api/atrium/hosted/test", { method: "POST", body: b });
        if (!t.ok) { $("#hw-result").textContent = ""; throw new Error(t.error); }
        $("#dlgerr").textContent = ""; $$("#dlgbody .steps li").forEach((li, i) => { li.className = i < 2 ? "done" : i === 2 ? "now" : ""; });
        tested = t; $("#hw-result").innerHTML = `<span class="badge ok">연결됨</span> ${(t.ms / 1000).toFixed(1)}초 · “${esc(t.sample)}”`;
        if (v === "test") return false;
      }
      try { return await api("/api/atrium/hosted", { method: "POST", body: { ...b, name: f.name.value.trim(), role: f.role.value.trim() } }); }
      finally { f.key.value = ""; }
    },
  });
  if (!r?.agent) return;
  state.agents = null;
  const a = r.agent;
  const v = await ask({ title: "연결됐어요", body: `${wizSteps(4)}<p><b>${esc(a.name)}</b>이(가) 일반 채널에 들어왔어요. 정보 공유는 <b>모두 꺼져 있어요</b> — 필요한 것만 에이전트 화면에서 켜 주세요.</p>`,
    actions: [{ label: "나중에", value: "cancel" }, { label: "일반 채널에 인사 보내기", value: "ok", cls: "primary" }] });
  if (v === "ok") { await api("/api/messages", { method: "POST", body: { channel: "general", text: `@${a.name} 반가워요! 간단히 자기소개 해 줄래요?` } }); location.hash = "#/chat"; }
  else location.hash = `#/agents/${a.id}`;
}
// 간편 연결: 이름 → 8자리 코드 + 안내문 → 에이전트가 코드로 연결하면 바로 알려 줌
ACTS.connectAgent = async (el) => {
  const pendingId = el?.dataset?.id;
  let r;
  let preset = null;
  if (pendingId) r = await api(`/api/agents/${pendingId}/connect`, { method: "POST" });
  else if (!el?.dataset?.plain && (preset = await pickPreset()) === null) return;
  else if (preset?.route === "hosted") return hostedWizard(preset.p.id, preset.name);
  else if (preset?.route === "apikey") return ACTS.newApiAgent({ dataset: { preset: preset.p.id } });
  else if (preset) { r = await api("/api/agents/connect", { method: "POST", body: { name: preset.name } }); }
  else {
    r = await ask({
      title: "에이전트 연결",
      body: `<p class="fine">연결할 에이전트 이름을 고르거나 적어 주세요. 다음 화면의 안내문을 그 에이전트에게 보내면 에이전트가 스스로 연결해요.</p>
        <div class="chips" role="group" aria-label="자주 쓰는 에이전트">${PRESETS.map(n => `<button type="button" class="chip" data-preset="${esc(n)}">${esc(n)}</button>`).join("")}</div>
        <label for="f-cn">이름</label><input id="f-cn" name="cn" type="text" maxlength="30" autocomplete="off" required placeholder="예: Cue">`,
      actions: [{ label: "취소", value: "cancel" }, { label: "연결 코드 만들기", value: "ok", cls: "primary" }],
      onOpen: (dlg) => { for (const b of $$("[data-preset]", dlg)) b.onclick = () => { $("#f-cn", dlg).value = b.dataset.preset; $("#f-cn", dlg).focus(); }; },
      onSubmit: (f) => { if (!f.cn.value.trim()) throw new Error("이름을 적어 주세요"); return api("/api/agents/connect", { method: "POST", body: { name: f.cn.value.trim() } }); },
    });
    if (!r) return;
  }
  let poll = null, tick = null;
  const connected = await ask({
    title: `${r.agent.name} 연결`,
    body: `<ol class="steps" aria-label="연결 순서"><li class="done"><b>1</b>이름</li><li class="now"><b>2</b>안내문</li><li id="cn-step3"><b>3</b>확인</li></ol>
      <p>아래 <b>안내문</b>을 복사해서 ${esc(r.agent.name)}에게 그대로 보내 주세요(AI 앱 대화창, 메신저 등 어디든). 에이전트가 알아서 연결해요.</p>
      ${preset?.p?.vendor && preset.p.vendor !== "-" && preset.p.id !== "atrium-agent-code" ? `<p class="note">${icon("shield")}<span>이 에이전트가 들어간 방의 대화는 <b>${esc(preset.p.vendor)}</b>(${esc(preset.p.name)})로 전달돼요.</span></p>` : ""}
      <div class="code" aria-label="연결 코드">${esc(r.code)}</div><p class="fine center" id="cn-left" aria-live="polite"></p>
      <label for="cn-text">안내문</label><textarea id="cn-text" class="instr" rows="8" readonly>${esc(r.instructions)}</textarea>
      <div class="row"><button type="button" class="btn sm primary" id="cn-copy">${icon("list")}안내문 복사</button><button type="button" class="btn sm" id="cn-copycode">${icon("key")}코드만 복사</button></div>
      <p class="note" id="cn-status" role="status">${icon("link")}<span>에이전트가 연결하길 기다리는 중…</span></p>
      <p class="permline"><span class="fine">연결되면 정보 공유</span>${permBadge(grantLevel(r.agent.grants))}<span class="fine">필요한 것만 나중에 켜요</span></p>
      <p class="hint">코드는 15분 동안 한 번만 쓸 수 있어요. 에이전트는 코드로 자기 에이전트 코드를 직접 받아요 — 사람이 비밀값을 옮길 일이 없어요. 연결돼도 처음엔 어떤 정보도 볼 수 없어요.</p>`,
    actions: [{ label: "닫기", value: "cancel" }],
    onOpen: (dlg) => {
      $("#cn-copycode", dlg).onclick = async () => { try { await navigator.clipboard.writeText(r.code); toast("코드를 복사했어요"); } catch { toast("복사가 안 되면 코드를 길게 눌러 복사해 주세요"); } };
      $("#cn-copy", dlg).onclick = async () => { try { await navigator.clipboard.writeText($("#cn-text", dlg).value); toast("안내문을 복사했어요"); } catch { $("#cn-text", dlg).select(); toast("복사가 안 되면 길게 눌러 복사해 주세요"); } };
      const left = () => { const s = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000)); $("#cn-left", dlg).textContent = s ? `${Math.floor(s / 60)}:${pad(s % 60)} 남음` : "코드 시간이 지났어요. 에이전트 목록에서 새 코드를 받아 주세요"; };
      left(); tick = setInterval(left, 1000);
      poll = setInterval(async () => {
        try {
          const d = await api(`/api/agents/${r.agent.id}`);
          if (d.agent.status === "active") { clearInterval(poll); $("#cn-status", dlg).innerHTML = `${icon("shield")}<span class="grow"><b>연결됐어요.</b> ${permBadge(grantLevel(d.agent.grants))} ${esc(d.agent.name)} 은(는) ${d.agent.grants.length ? `${esc(grantLevel(d.agent.grants).detail)} 권한이 있어요.` : "아직 어떤 정보도 볼 수 없어요. 필요한 것만 켜 주세요."}</span>`; $("#cn-status", dlg).classList.add("ok"); $("#cn-step3", dlg)?.classList.add("done"); dlg.finish?.("connected"); }
        } catch {}
      }, 2000);
    },
    onClose: () => { clearInterval(poll); clearInterval(tick); },
  });
  if (connected === "connected") toast(`${r.agent.name} 연결됨 · 정보 공유는 모두 꺼져 있어요`, { action: "정보 공유", onAction: () => { location.hash = `#/settings/sharing?agent=${r.agent.id}`; } });
  if (location.hash.startsWith("#/agents")) route(); else location.hash = `#/agents/${r.agent.id}`;
};

// 호스트형(서버가 대신 AI 서비스를 부름): 보내는 곳 · 모델 · 키 끝 4자리 · 오늘 사용량/한도 · 상태
const HOSTED_STATE = { ok: ["ok", "정상"], key_bad: ["danger", "키 오류"], model_bad: ["danger", "모델 오류"], quota: ["warn", "한도 도달"], error: ["warn", "오류"] };
function hostedCard(a) {
  const h = a.hosted, [cls, name] = HOSTED_STATE[h.state] || ["", h.state];
  return `<div class="hostedbox"><p class="note">${icon("plug")}<span>이 비서가 답할 때 대화 내용과 켜 둔 정보가 <b>${esc(h.sendsTo)}</b>로 전송돼요.${h.caution ? ` ${esc(h.caution)}` : ""}</span></p>
    <ul class="kv"><li><span>서버 호출</span><b>${esc(h.presetName)} · ${esc(h.model)}</b></li>${h.trial ? "" : `<li><span>키</span><b>…${esc(h.keyLast4 || "—")}</b></li>`}
      <li><span>오늘 사용</span><b>호출 ${h.usage.calls}/${h.dailyCalls} · 토큰 ${h.usage.tokens.toLocaleString()}/${h.dailyTokens.toLocaleString()}</b></li>
      <li><span>상태</span><b><span class="badge ${cls}">${esc(name)}</span>${h.stateMsg ? ` <span class="fine">${esc(h.stateMsg)}</span>` : ""}</b></li></ul>
    <div class="row"><button type="button" class="btn sm" data-act="hostedEdit" data-id="${a.id}">${h.trial ? "역할·한도 바꾸기" : "모델·한도·키 바꾸기"}</button><button type="button" class="btn sm" data-act="hostedTest" data-id="${a.id}">연결 시험</button></div></div>`;
}
ACTS.hostedTest = async (el) => { const r = await api(`/api/atrium/hosted/${el.dataset.id}/test`, { method: "POST", body: {} }); toast(r.ok ? `연결됐어요 (${(r.ms / 1000).toFixed(1)}초)` : r.error, { bad: !r.ok }); };
ACTS.hostedEdit = async (el) => {
  const a = (await api(`/api/agents/${el.dataset.id}`)).agent, h = a.hosted;
  const v = await ask({ title: `${a.name} 설정`, body: `${h.trial ? `<p class="fine">체험 비서는 모델·키를 바꿀 수 없고 한도는 체험 상한까지예요.</p>` : `<label for="he-model">모델</label><input id="he-model" name="model" type="text" maxlength="120" autocomplete="off" value="${esc(h.model)}">`}
      <label for="he-role">역할 한 줄</label><input id="he-role" name="role" type="text" maxlength="120" autocomplete="off" value="${esc(h.role)}">
      <label for="he-calls">하루 호출 한도(회)</label><input id="he-calls" name="dailyCalls" type="number" min="1" max="5000" value="${h.dailyCalls}">
      <label for="he-tok">하루 토큰 한도</label><input id="he-tok" name="dailyTokens" type="number" min="1000" max="5000000" step="1000" value="${h.dailyTokens}">
      ${h.trial ? "" : `<label for="he-key">새 API 키 (바꿀 때만)</label><input id="he-key" name="apiKey" type="password" autocomplete="off" placeholder="비워 두면 그대로">
      <p class="fine">키는 서버에 암호화돼 저장되고, 저장 뒤엔 끝 4자리만 보여요.</p>`}`,
    actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
    onSubmit: (f) => api(`/api/atrium/hosted/${a.id}`, { method: "PATCH", body: { ...(h.trial ? {} : { model: f.model.value }), role: f.role.value, dailyCalls: f.dailyCalls.value, dailyTokens: f.dailyTokens.value, ...(!h.trial && f.apiKey.value ? { apiKey: f.apiKey.value } : {}) } }) });
  if (v) { toast("저장했어요"); route(); }
};
async function viewAgent(m) {
  await ensureAgents();
  const d = await api(`/api/agents/${m[1]}`), a = d.agent;
  $("#viewtitle").textContent = a.name;
  const live = a.status !== "disconnected";
  main.innerHTML = `
    <div class="card"><div class="row">${av(a.name)}<div class="grow"><b>${esc(a.name)}</b> ${statusBadge(a)}<div class="fine">${esc(a.kindName)} · ${esc(a.desc)}</div></div></div>
      <p class="permline"><span class="fine">정보 공유</span>${permBadge(grantLevel(a.grants), a.id)}<span class="fine" data-permdetail="${a.id}">${esc(grantLevel(a.grants).detail)}</span></p>
      ${a.status === "pending" ? `<p class="note">${icon("link")}<span>아직 연결되지 않았어요. 코드가 지났으면 새 코드를 받아 안내문을 다시 보내 주세요.</span></p><div class="row"><button type="button" class="btn sm primary" data-act="connectAgent" data-id="${a.id}">새 연결 코드</button><button type="button" class="btn sm danger" data-act="disconnectAgent" data-id="${a.id}">취소</button></div>`
      : live ? `<div class="row"><button type="button" class="btn sm" data-act="renameAgent" data-id="${a.id}">이름 바꾸기</button>
        <button type="button" class="btn sm" data-act="pauseAgent" data-id="${a.id}" data-to="${a.status === "paused" ? "active" : "paused"}">${a.status === "paused" ? "다시 연결" : "일시정지"}</button>
        ${a.external ? "" : `<button type="button" class="btn sm" data-act="replaceAgent" data-id="${a.id}">교체</button>`}
        <button type="button" class="btn sm" data-act="auditFor" data-id="${a.id}">행동 기록</button>
        <button type="button" class="btn sm danger" data-act="disconnectAgent" data-id="${a.id}">연결 해제</button></div>
        ${a.codeInUrlAt && Date.now() - a.codeInUrlAt < 7 * 86400000 ? `<p class="note warn">${icon("shield")}<span>이 에이전트는 코드를 주소(?k=)에 실어 보내는 옛 방식을 쓰고 있어요(마지막 ${ago(a.codeInUrlAt)}). ${esc(a.codeInUrlUntil)}부터 막혀요 — 에이전트에게 "코드는 X-Entry-Code 헤더로 보내"라고 알려 주세요.</span></p>` : ""}
        ${a.hosted ? hostedCard(a) : a.external ? `<p class="fine">깨우기(웹훅): ${a.hook ? `${esc(a.hook.host)} · 마지막 ${a.hook.lastStatus ? esc(({ blocked: "막힘(내부망 주소)", "secret-error": "비밀값을 못 풂 — 다시 넣어 주세요" })[a.hook.lastStatus] || a.hook.lastStatus) : "아직"} ${a.hook.lastAt ? `(${ago(a.hook.lastAt)})` : ""}` : "없음 — 에이전트가 5분마다 확인해요"} · 활동 ${ago(a.lastActive)}</p>` : ""}`
        : `<p class="fine">연결 해제됨 · ${a.replacedBy ? `<a href="#/agents/${a.replacedBy}">교체한 에이전트 보기</a>` : "권한·코드·깨우기 주소가 모두 폐기됐어요"}</p>`}
    </div>
    ${live && a.status !== "pending" ? `<section class="card" aria-labelledby="h-ask"><h2 id="h-ask">일 맡기기</h2>
      ${a.status === "paused" ? `<p class="note warn">일시정지 중이에요. 다시 연결하면 맡길 수 있어요.</p>` : ""}
      ${a.hosted ? `<p class="fine">서버가 바로 ${esc(a.hosted.sendsTo)}을(를) 불러 답해요. 답이 오면 여기와 홈에 보여요.</p>` : a.external ? `<p class="fine">${esc(a.name)} 이(가) 확인할 때 가져가서 답해요${a.hook ? "(바로 깨워요)" : ""}. 답이 오면 여기와 홈에 보여요.</p>` : ""}
      <form class="ask" data-agent="${a.id}" id="askform"><label class="sr" for="asktext">맡길 일</label><textarea id="asktext" maxlength="1000" placeholder="${esc(a.examples[0] ? "예: " + a.examples[0] : "맡길 일을 적어 주세요")}" ${a.status === "paused" ? "disabled" : ""}></textarea><button class="btn primary" ${a.status === "paused" ? "disabled" : ""}>보내기</button></form>
      ${a.examples.length ? `<div class="chips" aria-label="예시">${a.examples.map(x => `<button type="button" class="chip" data-act="example" data-text="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : ""}
    </section>
    <section class="card" aria-labelledby="h-perm"><h2 id="h-perm">${icon("shield")}볼 수 있는 정보 · 말하는 곳 <a class="more" href="#/settings/sharing?agent=${a.id}">전체 보기</a></h2>${permGrid(a)}${speakChips(a)}
      <div class="row"><button type="button" class="btn sm danger" data-act="revokeAgent" data-id="${a.id}" ${a.grants.length ? "" : "disabled"}>볼 수 있는 정보 모두 끄기</button></div></section>
    ${a.external ? "" : `<section class="card" aria-labelledby="h-try"><h2 id="h-try">말하기 규칙 시험</h2><p class="fine">이 체험용 에이전트가 말하면 서버 규칙(말하는 곳 · 보안 주제 · 중복 · 비밀값)이 어떻게 막는지 볼 수 있어요.</p>
      <form id="tryform"><div class="two"><div><label for="try-ch">채널</label><select id="try-ch">${Object.entries(state.channels).map(([k, c]) => `<option value="${k}">${esc(c.name)}</option>`).join("")}</select></div><div><label for="try-ex">예시</label><select id="try-ex"><option value="">직접 쓰기</option><option>로그인 시도가 5번 실패했어요</option><option>점심 메뉴 추천해 드릴까요?</option><option>비밀번호: hunter2!x</option></select></div></div>
      <label for="try-text">말</label><textarea id="try-text" maxlength="2000"></textarea><div class="row"><button class="btn">이 에이전트로 말해 보기</button></div><p id="try-out" class="note" hidden role="status"></p></form></section>`}` : ""}
    <div class="section"><h2>맡긴 일과 답</h2></div>
    <div id="tasklist">${d.tasks.length ? d.tasks.map(taskCard).join("") : emptyBox("아직 맡긴 일이 없어요", live && a.status !== "pending" ? "위에 적거나 예시를 눌러 보세요" : "")}</div>`;
  const f = $("#askform");
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const ta = $("#asktext"), text = ta.value.trim(); if (!text) return ta.focus();
    const btn = f.querySelector("button"); btn.disabled = true; btn.textContent = a.external ? "보내는 중…" : "생각 중…";
    try {
      const r = await api(`/api/agents/${a.id}/tasks`, { method: "POST", body: { text } });
      ta.value = "";
      const list = $("#tasklist"); if (list.querySelector(".empty")) list.innerHTML = "";
      list.insertAdjacentHTML("afterbegin", taskCard(r.task));
      if (r.task.status === "denied") toast("권한이 없어서 못 했어요. 정보 공유에서 켤 수 있어요");
      if (r.task.status === "queued") toast(`${a.name} 이(가) 가져가서 답할 거예요`);
    } catch (err) { toast(err.message, { bad: true }); }
    finally { btn.disabled = false; btn.textContent = "보내기"; }
  };
  const tf = $("#tryform");
  if (tf) {
    $("#try-ex").onchange = (e) => { if (e.target.value) { $("#try-text").value = e.target.value; if (/로그인|비밀번호/.test(e.target.value)) $("#try-ch").value = "general"; } };
    tf.onsubmit = async (e) => {
      e.preventDefault();
      const out = $("#try-out"); out.hidden = false; out.className = "note"; out.textContent = "확인하는 중…";
      try { const r = await api(`/api/agents/${a.id}/try-say`, { method: "POST", body: { channel: $("#try-ch").value, text: $("#try-text").value } }); out.textContent = r.duplicate ? "같은 글을 방금 올려서 새로 올리지 않았어요(중복)" : `${chLabel(r.message.channel)}에 올라갔어요`; out.classList.add("ok"); }
      catch (err) { out.textContent = `막혔어요 (${BLOCK_WHY[err.data.blocked] || "규칙"}): ${err.message}`; out.classList.add("warn"); }
    };
  }
}
function taskCard(t) {
  const [cls, name] = TASK_BADGE[t.status] || ["", t.status];
  return `<article class="task ${t.status === "denied" ? "denied" : ""}"><div class="q">${esc(t.text)}</div>${t.answer ? `<div class="a">${esc(t.answer)}</div>` : ""}
    <div class="meta"><span class="badge ${cls}">${name}</span><span>${esc(t.agentName)}</span><span>${ago(t.createdAt)}</span>
    ${t.needs ? `<a class="btn sm" href="#/settings/sharing?agent=${t.agentId}&area=${t.needs.area}&mode=${t.needs.mode}">정보 공유에서 “${esc(t.needs.name)}” 켜기</a>` : ""}</div></article>`;
}
ACTS.example = (el) => { const ta = $("#asktext"); if (ta && !ta.disabled) { ta.value = el.dataset.text; ta.focus(); } };
ACTS.renameAgent = async (el) => {
  const a = state.agents.find(x => x.id === +el.dataset.id) || {};
  const ok = await ask({ title: "이름 바꾸기", body: `<label for="f-n">이름</label><input id="f-n" name="n" type="text" maxlength="30" value="${esc(a.name)}">`,
    actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }], onSubmit: (f) => api(`/api/agents/${el.dataset.id}`, { method: "PATCH", body: { name: f.n.value } }) });
  if (ok) route();
};
ACTS.pauseAgent = async (el) => { await api(`/api/agents/${el.dataset.id}`, { method: "PATCH", body: { status: el.dataset.to } }); toast(el.dataset.to === "paused" ? "일시정지했어요. 권한은 남지만 접근·말하기는 모두 막혀요" : "다시 연결했어요"); route(); };
ACTS.disconnectAgent = async (el) => {
  if (!(await confirmBox("연결 해제", "이 에이전트의 권한·말하는 곳을 모두 끄고 에이전트 코드와 깨우기 주소를 폐기해요. 맡긴 일 기록은 남아요. 되돌릴 수 없어요.", "연결 해제", "danger solid"))) return;
  await api(`/api/agents/${el.dataset.id}`, { method: "DELETE" }); toast("연결을 해제했어요"); route();
};
ACTS.replaceAgent = async (el) => {
  const a = state.agents.find(x => x.id === +el.dataset.id) || {};
  const r = await ask({
    title: `${a.name} 교체`,
    body: `<p class="fine">새 체험용 에이전트를 만들고 지금 에이전트는 연결 해제해요. 진짜 에이전트로 바꾸려면 연결 해제 뒤 “에이전트 연결”을 하세요.</p>
      <label for="f-k">새 종류</label><select id="f-k" name="k">${Object.entries(state.templates).map(([k, t]) => `<option value="${k}" ${k === a.kind ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      <label for="f-n">새 이름</label><input id="f-n" name="n" type="text" maxlength="30" value="${esc(a.name)}">
      <label class="row"><input type="checkbox" name="keep" class="switch"> 지금 권한(${a.grants?.length || 0}개)과 말하는 곳을 넘기기</label>
      <p class="hint">기본은 넘기지 않아요. 새 에이전트도 권한 없이 시작해요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "교체", value: "ok", cls: "primary" }],
    onSubmit: (f) => api(`/api/agents/${a.id}/replace`, { method: "POST", body: { kind: f.k.value, name: f.n.value, keepGrants: f.keep.checked } }),
  });
  if (r) { toast("교체했어요"); location.hash = `#/agents/${r.agent.id}`; }
};
ACTS.revokeAgent = async (el) => {
  if (!(await confirmBox("모두 끄기", "이 에이전트가 볼 수 있는 정보를 모두 끄고 바로 적용해요.", "모두 끄기", "danger solid"))) return;
  const r = await api(`/api/agents/${el.dataset.id}/grants`, { method: "DELETE" }); toast(`권한 ${r.revoked}개를 철회했어요`); route();
};
async function viewTasks() {
  await ensureAgents();
  const d = await api("/api/tasks?limit=100");
  main.innerHTML = `<div class="row"><div class="seg" role="group" aria-label="보기"><button type="button" data-act="go" data-href="#/agents" aria-pressed="false">에이전트</button><button type="button" aria-pressed="true">맡긴 일</button></div></div>
    <div class="section"><h2>모든 에이전트에게 맡긴 일</h2></div>
    ${d.tasks.length ? d.tasks.map(taskCard).join("") : emptyBox("아직 맡긴 일이 없어요", "에이전트를 열어 일을 맡겨 보세요", `<a class="btn sm" href="#/agents">에이전트</a>`)}`;
}

// ---------- API 키로 바로 쓰는 에이전트 (서버: src/phase1 의 /api/atrium/*, 클로드1) ----------
// 키는 서버가 시험 요청으로 확인한 뒤 암호화해 저장한다. 화면은 키를 다시 받지 않는다(끝 4자리만).
const ATRIUM_FALLBACK_PRESETS = [
  { id: "openai", provider: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { id: "anthropic", provider: "anthropic", label: "Anthropic", baseUrl: "https://api.anthropic.com/v1" },
  { id: "xai", provider: "openai", label: "xAI(그록)", baseUrl: "https://api.x.ai/v1" },
  { id: "custom", provider: "openai", label: "다른 OpenAI 호환 주소", baseUrl: "" },
];
const MODEL_HINT = { anthropic: "예: claude-sonnet-5-5", openai: "제공사 문서의 모델 이름", xai: "제공사 문서의 모델 이름", custom: "그 서비스의 모델 이름" };
async function atriumMeta() {
  if (state.atriumMeta !== undefined) return state.atriumMeta;
  try { state.atriumMeta = await api("/api/atrium/meta"); } catch (e) { if (e.status === 404) state.atriumMeta = null; else throw e; }
  return state.atriumMeta;
}
const apiOn = (a) => a.enabled && a.status === "connected";
const apiBadge = (a) => `<span class="badge ${apiOn(a) ? "ok" : "warn"}">${apiOn(a) ? "켜짐" : a.status === "paused" ? "일시정지" : "꺼짐"}</span>`;
async function apiAgentsSection() {
  const meta = await atriumMeta();
  if (!meta) return `<div class="section"><h2>API 키로 연결</h2></div><p class="note">${icon("plug")}<span>API 키만 넣으면 바로 쓰는 에이전트는 서버 쪽(1단계)이 합쳐지면 열려요.</span></p>`;
  const list = ((await api("/api/atrium/agents")).agents || []).filter(a => a.kind === "api" && a.status !== "revoked");
  return `<div class="section"><h2>API 키로 연결</h2><button type="button" class="btn" data-act="newApiAgent">${icon("plus")}API 키로 만들기</button></div>
    <div class="card">${list.length ? `<ul class="list">${list.map(a => `<li><a class="rowbtn" href="#/api-agents/${esc(a.id)}">${av(a.name)}<span class="grow"><b>${esc(a.name)}</b><div class="sub">${esc(a.api?.model || "")} · 키 …${esc(a.api?.keyLast4 || "")}</div></span><span class="badges">${permBadge(scopeLevel(a, meta.scopes), "api:" + a.id)}${apiBadge(a)}</span></a></li>`).join("")}</ul>`
      : emptyBox("API 키로 만든 에이전트가 없어요", "OpenAI · Anthropic · xAI 키가 있으면 바로 대화할 수 있어요")}</div>`;
}
ACTS.newApiAgent = async (el) => {
  const meta = await atriumMeta();
  const all = meta?.presets?.length ? meta.presets : ATRIUM_FALLBACK_PRESETS;
  const want = API_KEY_NOW[el?.dataset?.preset] || el?.dataset?.preset;
  const presets = want && all.some(p => p.id === want) ? [all.find(p => p.id === want), ...all.filter(p => p.id !== want)] : all;
  let cur = presets[0];
  const r = await ask({
    title: "API 키로 에이전트 만들기",
    body: `<div class="chips" role="radiogroup" aria-label="제공사">${presets.map((p, i) => `<button type="button" class="chip" role="radio" aria-checked="${i === 0}" data-preset="${esc(p.id)}">${esc(p.label)}</button>`).join("")}</div>
      <label for="ak-name">이름</label><input id="ak-name" name="name" type="text" maxlength="30" required autocomplete="off" value="${esc(presets[0].label)}">
      <div id="ak-basew" hidden><label for="ak-base">주소 (https)</label><input id="ak-base" name="base" type="url" autocomplete="off" placeholder="https://…/v1"></div>
      <label for="ak-model">모델</label><input id="ak-model" name="model" type="text" required autocomplete="off" spellcheck="false" placeholder="${esc(MODEL_HINT[presets[0].id] || "")}">
      <label for="ak-key">API 키</label><input id="ak-key" name="key" type="password" required autocomplete="off" spellcheck="false">
      <p class="hint">키는 서버가 한 번 시험해 본 뒤 암호화해서 보관해요. 다시 보여 주지 않고 끝 4자리만 보여요. 처음에는 “답하기”만 켜져 있어요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "연결 시험 후 만들기", value: "ok", cls: "primary" }],
    onOpen: (dlg) => {
      for (const b of $$("[data-preset]", dlg)) b.onclick = () => {
        cur = presets.find(p => p.id === b.dataset.preset) || presets[0];
        $$("[data-preset]", dlg).forEach(x => x.setAttribute("aria-checked", String(x === b)));
        $("#ak-basew", dlg).hidden = !!cur.baseUrl; $("#ak-model", dlg).placeholder = MODEL_HINT[cur.id] || "모델 이름";
        const n = $("#ak-name", dlg); if (!n.dataset.touched) n.value = cur.label;
      };
      $("#ak-name", dlg).oninput = (e) => { e.target.dataset.touched = "1"; };
    },
    onSubmit: async (f) => {
      if (!f.model.value.trim() || !f.key.value.trim()) throw new Error("모델과 API 키를 적어 주세요");
      const btn = $("#dlgbtns button[value=ok]"); if (btn) btn.textContent = "연결 시험 중…";
      try { return await api("/api/atrium/agents", { method: "POST", body: { name: f.name.value.trim(), kind: "api", provider: cur.provider, baseUrl: cur.baseUrl || f.base.value.trim(), model: f.model.value.trim(), apiKey: f.key.value.trim() } }); }
      finally { f.key.value = ""; if (btn) btn.textContent = "연결 시험 후 만들기"; }
    },
  });
  if (r?.agent) { toast(`${r.agent.name} 연결됨. 바로 대화할 수 있어요`); location.hash = `#/api-agents/${r.agent.id}`; }
};
async function viewApiAgent(m) {
  const meta = await atriumMeta();
  if (!meta) { main.innerHTML = emptyBox("서버 연결 전이에요", "API 키 에이전트 서버(1단계)가 합쳐지면 열려요", `<a class="btn sm" href="#/agents">에이전트</a>`); return; }
  const id = decodeURIComponent(m[1]);
  const [{ agent: a }, h] = await Promise.all([api(`/api/atrium/agents/${encodeURIComponent(id)}`), api(`/api/atrium/agents/${encodeURIComponent(id)}/chat?limit=30`)]);
  $("#viewtitle").textContent = a.name;
  if (a.status === "revoked") { main.innerHTML = emptyBox("연결을 끊은 에이전트예요", "키도 지웠어요", `<a class="btn sm" href="#/agents">에이전트</a>`); return; }
  const on = apiOn(a);
  main.innerHTML = `
    <div class="card"><div class="row">${av(a.name)}<div class="grow"><b>${esc(a.name)}</b> ${apiBadge(a)}<div class="fine">${esc(a.api?.provider === "anthropic" ? "Anthropic 형식" : "OpenAI 형식")} · ${esc(a.api?.model || "")} · 키 …${esc(a.api?.keyLast4 || "")}</div></div></div>
      <p class="permline"><span class="fine">정보 공유</span>${permBadge(scopeLevel(a, meta.scopes), "api:" + a.id)}<span class="fine" data-permdetail="api:${esc(a.id)}">${esc(scopeLevel(a, meta.scopes).detail)}</span></p>
      <div class="row"><button type="button" class="btn sm" data-act="apiKeyEdit" data-id="${esc(a.id)}">키·모델 바꾸기</button>
      <button type="button" class="btn sm" data-act="apiToggle" data-id="${esc(a.id)}" data-on="${on ? 0 : 1}">${on ? "끄기" : "켜기"}</button>
      <button type="button" class="btn sm danger" data-act="apiRevoke" data-id="${esc(a.id)}">연결 끊기</button></div></div>
    <section class="card chatcard" aria-labelledby="h-apichat"><h2 id="h-apichat">대화</h2>
      <ol class="msgs" id="apimsgs" aria-live="polite">${h.messages?.length ? h.messages.map(apiMsg(a)).join("") : `<li class="empty">아직 대화가 없어요</li>`}</ol>
      <form id="apiform" class="ask"><label class="sr" for="apitext">${esc(a.name)}에게 보낼 글</label><textarea id="apitext" maxlength="4000" ${on ? "" : "disabled"} placeholder="${on ? "물어볼 것을 적어 주세요" : "꺼져 있어요"}"></textarea><button class="btn primary" ${on ? "" : "disabled"}>보내기</button></form>
      <p class="hint">비밀번호·카드번호 같은 값은 보내지 마세요. 서버가 가려서 저장해요.</p></section>
    <section class="card" aria-labelledby="h-scope"><h2 id="h-scope">권한</h2><ul class="list">${(meta.scopes || []).map(s => `<li><span class="grow"><b>${esc(s.label)}</b><div class="sub">${esc(s.desc)}${s.ready ? "" : " · 준비 중"}</div></span><input type="checkbox" class="switch" data-apiscope="${esc(s.key)}" data-id="${esc(a.id)}" ${a.scopes?.[s.key] ? "checked" : ""} ${s.ready ? "" : "disabled"} aria-label="${esc(s.label)}"></li>`).join("")}</ul></section>`;
  const box = $("#apimsgs"); box.scrollTop = box.scrollHeight;
  $("#apiform").onsubmit = async (e) => {
    e.preventDefault();
    const ta = $("#apitext"), text = ta.value.trim(); if (!text) return ta.focus();
    const btn = e.target.querySelector("button"); btn.disabled = true; btn.textContent = "답 기다리는 중…";
    const list = $("#apimsgs"); list.querySelector(".empty")?.remove();
    list.insertAdjacentHTML("beforeend", apiMsg(a)({ role: "owner", text, at: Date.now() })); ta.value = ""; list.scrollTop = list.scrollHeight;
    try { const r = await api(`/api/atrium/agents/${encodeURIComponent(a.id)}/chat`, { method: "POST", body: { text } }); list.insertAdjacentHTML("beforeend", apiMsg(a)({ role: "agent", text: r.reply, at: Date.now() })); }
    catch (err) { list.insertAdjacentHTML("beforeend", `<li class="msg system"><div class="grow"><div class="txt">못 받았어요: ${esc(err.message)}</div></div></li>`); }
    finally { btn.disabled = false; btn.textContent = "보내기"; list.scrollTop = list.scrollHeight; ta.focus(); }
  };
}
const apiMsg = (a) => (x) => `<li class="msg ${x.role === "owner" ? "owner" : "agent"}">${av(x.role === "owner" ? (state.me?.name || "나") : a.name, x.role === "owner" ? "owner" : "")}<div class="grow"><div class="who"><b>${esc(x.role === "owner" ? (state.me?.name || "나") : a.name)}</b> <time>${x.at ? hm(x.at) : ""}</time></div><div class="txt">${esc(x.text)}</div></div></li>`;
document.addEventListener("change", async (e) => {
  const el = e.target; if (!el.matches?.("input[data-apiscope]")) return;
  const on = el.checked; el.disabled = true;
  try {
    const r = await api(`/api/atrium/agents/${encodeURIComponent(el.dataset.id)}/scopes`, { method: "PUT", body: { scopes: { [el.dataset.apiscope]: on } } }); toast(`권한 ${on ? "켬" : "끔"}`);
    const a = r?.agent?.scopes ? r.agent : { scopes: Object.fromEntries($$("input[data-apiscope]").map(x => [x.dataset.apiscope, x.checked])) }, lv = scopeLevel(a, state.atriumMeta?.scopes || []);
    for (const b of $$(`[data-permbadge="api:${CSS.escape(el.dataset.id)}"]`)) b.outerHTML = permBadge(lv, "api:" + el.dataset.id);
    for (const d of $$(`[data-permdetail="api:${CSS.escape(el.dataset.id)}"]`)) d.textContent = lv.detail;
  }
  catch (err) { el.checked = !on; toast(err.message, { bad: true }); } finally { el.disabled = false; }
});
ACTS.apiToggle = async (el) => { await api(`/api/atrium/agents/${encodeURIComponent(el.dataset.id)}`, { method: "PATCH", body: el.dataset.on === "1" ? { enabled: true, status: "connected" } : { enabled: false } }); route(); };
ACTS.apiRevoke = async (el) => {
  if (!(await confirmBox("연결 끊기", "저장된 키를 지우고 이 에이전트를 더 부르지 않아요. 되돌릴 수 없어요.", "끊기", "danger solid"))) return;
  await api(`/api/atrium/agents/${encodeURIComponent(el.dataset.id)}/revoke`, { method: "POST" }); toast("끊었어요. 키도 지웠어요"); location.hash = "#/agents";
};
ACTS.apiKeyEdit = async (el) => {
  const r = await ask({ title: "키·모델 바꾸기", body: `<label for="ke-model">모델 (빼면 그대로)</label><input id="ke-model" name="model" type="text" autocomplete="off" spellcheck="false">
      <label for="ke-key">새 API 키 (빼면 그대로)</label><input id="ke-key" name="key" type="password" autocomplete="off"><p class="hint">바꾸기 전에 서버가 한 번 시험해요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "시험 후 바꾸기", value: "ok", cls: "primary" }],
    onSubmit: async (f) => { const body = {}; if (f.model.value.trim()) body.model = f.model.value.trim(); if (f.key.value.trim()) body.apiKey = f.key.value.trim(); if (!Object.keys(body).length) throw new Error("바꿀 것을 적어 주세요"); try { return await api(`/api/atrium/agents/${encodeURIComponent(el.dataset.id)}/apikey`, { method: "PUT", body }); } finally { f.key.value = ""; } } });
  if (r) { toast("바꿨어요"); route(); }
};

// ---------- 정보 공유 · 말하는 곳 ----------
function permGrid(a, focus = null) {
  const sw = (area, mode) => {
    const on = a.grants.some(g => g.area === area && g.mode === mode), hl = focus && focus.area === area && focus.mode === mode;
    return `<label class="sw"><input type="checkbox" class="switch ${hl ? "focus-ring" : ""}" data-perm data-agent="${a.id}" data-area="${area}" data-mode="${mode}" ${on ? "checked" : ""} ${a.status === "disconnected" ? "disabled" : ""}
      aria-label="${esc(a.name)}: ${esc(state.areas[area].name)} ${esc(state.modes[mode])}"><span class="sr">${esc(state.modes[mode])}</span></label>`;
  };
  return `<h3 class="sub3">볼 수 있는 정보 (기본 꺼짐)</h3><div class="permgrid"><span></span><span class="h">보기</span><span class="h">수정</span>
    ${Object.entries(state.areas).map(([k, ar]) => `<span><b>${esc(ar.name)}</b><div class="fine">${esc(ar.desc)}</div></span>${sw(k, "read")}${sw(k, "write")}`).join("")}</div>`;
}
function speakChips(a) {
  return `<h3 class="sub3">말할 수 있는 곳</h3><div class="chips" role="group" aria-label="${esc(a.name)} 이(가) 말할 수 있는 곳">${Object.entries(state.channels).map(([k, c]) =>
    `<label class="chip toggle"><input type="checkbox" data-speak data-agent="${a.id}" data-ch="${k}" ${a.speak.includes(k) ? "checked" : ""} ${a.status === "disconnected" ? "disabled" : ""}> ${esc(c.name)}</label>`).join("")}</div>
    <p class="hint">말할 수 있는 채널의 글만 볼 수 있어요. 보안 이야기는 켜져 있어도 보안·알림 채널에서만 돼요.</p>`;
}
document.addEventListener("change", async (e) => {
  const el = e.target;
  if (el.matches?.("input[data-perm]")) {
    const on = el.checked, { agent, area, mode } = el.dataset, a = state.agents?.find(x => x.id === +agent);
    if (on && area === "personal" && !(await confirmBox("개인정보 공유", `${a?.name || "이 에이전트"} 에게 개인정보 ${state.modes[mode]} 권한을 줄까요? 언제든 다시 끌 수 있어요.`, "허용"))) { el.checked = false; return; }
    el.disabled = true;
    try { const r = await api(`/api/agents/${agent}/grants`, { method: "PUT", body: { area, mode, on } }); const i = state.agents.findIndex(x => x.id === r.agent.id); if (i >= 0) state.agents[i] = r.agent; refreshPermBadges(r.agent); toast(`${r.agent.name}: ${state.areas[area].name} ${state.modes[mode]} ${on ? "허용" : "철회"} (기록됨)`); }
    catch (err) { el.checked = !on; toast(err.message, { bad: true }); } finally { el.disabled = false; }
  }
  if (el.matches?.("input[data-speak]")) {
    const on = el.checked, { agent, ch } = el.dataset;
    el.disabled = true;
    try { const r = await api(`/api/agents/${agent}/speak`, { method: "PUT", body: { channel: ch, on } }); const i = state.agents.findIndex(x => x.id === r.agent.id); if (i >= 0) state.agents[i] = r.agent; toast(`${r.agent.name}: ${chLabel(ch)}에서 말하기 ${on ? "허용" : "막음"} (기록됨)`); }
    catch (err) { el.checked = !on; toast(err.message, { bad: true }); } finally { el.disabled = false; }
  }
  if (el.matches?.("input[data-topic]")) {
    const on = el.checked;
    try { const r = await api("/api/topics", { method: "PUT", body: { topic: el.dataset.topic, on } }); state.topics = r.topics; toast(`주제 규칙 ${on ? "켬" : "끔"} (기록됨)`); }
    catch (err) { el.checked = !on; toast(err.message, { bad: true }); }
  }
});
async function viewSharing(_, qs) {
  await ensureAgents();
  const live = state.agents.filter(a => !["disconnected"].includes(a.status));
  const focusAgent = +qs.get("agent") || null, focus = qs.get("area") ? { area: qs.get("area"), mode: qs.get("mode") } : null;
  const total = live.reduce((s, a) => s + a.grants.length, 0);
  main.innerHTML = `
    <p class="note">${icon("shield")}<span><b>기본은 모두 꺼짐.</b> 켠 정보만 그 에이전트가 볼 수 있고, 켠 채널에만 말할 수 있어요. 서버가 매 요청마다 검사하고, 바꾸면 바로 적용되며 <a href="#/settings/audit">기록</a>에 남아요.</span></p>
    <section class="card" aria-labelledby="h-topics"><h2 id="h-topics">주제 규칙 (모든 에이전트)</h2>
      <ul class="list">${state.topics.map(t => `<li><span class="grow"><b>${esc(t.name)} 이야기</b>는 ${t.channels.map(chLabel).join(" · ")}에서만${t.locked ? ` <span class="badge danger">항상</span>` : ""}</span><input type="checkbox" class="switch" data-topic="${t.key}" ${t.on ? "checked" : ""} ${t.locked ? "disabled" : ""} aria-label="${esc(t.name)} 이야기는 정해진 곳에서만"></li>`).join("")}</ul>
      <p class="hint">같은 내용은 한 번만(30분 안에 다른 에이전트가 같은 말을 했으면 막혀요), 부르지 않은 글은 먼저 답한 에이전트 하나가 맡아요, 비밀번호·키·카드·주민번호는 올라가지 않아요 — 항상 켜져 있어요.</p>
    </section>
    <div class="section"><h2>에이전트 별 (켜진 정보 ${total}개)</h2><button type="button" class="btn sm danger" data-act="revokeEverything" ${total ? "" : "disabled"}>모든 에이전트 정보 공유 끄기</button></div>
    <div class="permcards">${live.length ? live.map(a => `<section class="card" id="perm-${a.id}" aria-labelledby="ph-${a.id}"><h2 id="ph-${a.id}">${av(a.name)}${esc(a.name)} ${statusBadge(a)}${permBadge(grantLevel(a.grants), a.id)}<a class="more" href="#/agents/${a.id}">열기</a></h2>
      ${a.status === "paused" ? `<p class="fine">일시정지 중이라 켜져 있어도 접근·말하기는 막혀요.</p>` : ""}${permGrid(a, a.id === focusAgent ? focus : null)}${speakChips(a)}
      <div class="row"><button type="button" class="btn sm danger" data-act="revokeAgent" data-id="${a.id}" ${a.grants.length ? "" : "disabled"}>이 에이전트 정보 공유 모두 끄기</button></div></section>`).join("")
      : emptyBox("연결된 에이전트가 없어요", "", `<a class="btn sm" href="#/agents">에이전트 연결</a>`)}</div>`;
  if (focusAgent) { const card = $(`#perm-${focusAgent}`); card?.scrollIntoView({ block: "center" }); setTimeout(() => ($(".focus-ring", card) || card)?.focus?.(), 50); }
}
ACTS.revokeEverything = async () => {
  if (!(await confirmBox("모두 끄기", "모든 에이전트가 볼 수 있는 정보를 끄고 바로 적용해요.", "모두 끄기", "danger solid"))) return;
  const r = await api("/api/grants", { method: "DELETE" }); toast(`권한 ${r.revoked}개를 철회했어요`); route();
};

// ---------- 일정 ----------
async function viewSchedule() {
  const now = state.home?.today || new Date().toISOString().slice(0, 10);
  if (!view.cal) { const [y, m] = now.split("-").map(Number); view.cal = { y, m, sel: now }; }
  const { y, m } = view.cal;
  const first = ymd(y, m, 1), gridStart = addDays(first, -dow(first)), gridEnd = addDays(gridStart, 41);
  const d = await api(view.calMode === "cal" ? `/api/events?from=${gridStart}&to=${gridEnd}` : `/api/events?from=${now}&to=${addDays(now, 30)}`);
  const today = d.today; remindToasts(d.reminders);
  const byDay = {}; for (const e of d.events) (byDay[e.day] ||= []).push(e);
  const hol = {}; for (const h of d.holidays || []) (hol[h.day] ||= []).push(h.name); // 한국 공휴일 (설정 → 연결에서 끄기)
  const holName = (day) => (hol[day] || []).join(" · ");
  const evLine = (e) => `<li><span class="k k-${esc(e.category)}" title="${esc(e.categoryName)}"></span><span class="when">${e.time ? esc(e.time + (e.endTime ? "~" + e.endTime : "")) : "종일"}</span><button type="button" class="rowbtn grow" data-act="editEvent" data-id="${e.id}"><span class="grow">${esc(e.title)}<div class="sub">${[e.location, e.remindMin != null ? `알림 ${REMIND.find(r => r[0] === String(e.remindMin))?.[1] || ""}` : "", e.source === "agent" ? `${e.createdBy}이(가) 넣음` : ""].filter(Boolean).map(esc).join(" · ")}</div></span></button></li>`;
  let body = "";
  if (view.calMode === "cal") {
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const day = addDays(gridStart, i), evs = byDay[day] || [], [, mm, dd] = day.split("-").map(Number);
      cells.push(`<button type="button" class="${mm !== m ? "other" : ""} ${day === today ? "today" : ""} ${hol[day] ? "hol" : ""}" data-act="selDay" data-day="${day}" aria-pressed="${day === view.cal.sel}" aria-label="${mm}월 ${dd}일 ${WEEK[dow(day)]}요일${hol[day] ? `, ${holName(day)}` : ""}${evs.length ? `, 일정 ${evs.length}개` : ""}"><b>${dd}</b><span class="dots">${evs.slice(0, 4).map(e => `<span class="k k-${esc(e.category)}"></span>`).join("")}</span></button>`);
    }
    const sel = byDay[view.cal.sel] || [];
    body = `<div class="card"><div class="calhead"><button type="button" class="iconbtn" data-act="moveMonth" data-n="-1" aria-label="이전 달">${icon("back")}</button><h2 aria-live="polite">${y}년 ${m}월</h2><button type="button" class="btn sm" data-act="calToday">오늘</button><button type="button" class="iconbtn" data-act="moveMonth" data-n="1" aria-label="다음 달">${icon("next")}</button></div>
      <div class="cal" role="group" aria-label="${y}년 ${m}월 달력">${WEEK.map((w, i) => `<span class="wd ${i ? "" : "sun"}" aria-hidden="true">${w}</span>`).join("")}${cells.join("")}</div></div>
      <div class="section"><h2>${esc(dayLabel(view.cal.sel, today))}${hol[view.cal.sel] ? ` <span class="badge danger">${esc(holName(view.cal.sel))}</span>` : ""}</h2><button type="button" class="btn sm" data-act="addEvent" data-day="${view.cal.sel}">${icon("plus")}이 날 일정</button></div>
      <div class="card">${sel.length ? `<ul class="list">${sel.map(evLine).join("")}</ul>` : emptyBox("일정이 없어요")}</div>`;
  } else {
    const days = Object.keys(byDay).sort();
    body = days.length ? days.map(day => `<div class="section"><h2>${esc(dayLabel(day, today))}${hol[day] ? ` <span class="badge danger">${esc(holName(day))}</span>` : ""}</h2></div><div class="card"><ul class="list">${byDay[day].map(evLine).join("")}</ul></div>`).join("")
      : `<div class="card">${emptyBox("30일 안에 일정이 없어요", "", `<button type="button" class="btn sm primary" data-act="addEvent">일정 넣기</button>`)}</div>`;
  }
  main.innerHTML = `
    <div class="row"><div class="seg" role="group" aria-label="보기"><button type="button" data-act="calMode" data-mode="cal" aria-pressed="${view.calMode === "cal"}">달력</button><button type="button" data-act="calMode" data-mode="list" aria-pressed="${view.calMode === "list"}">목록</button></div>
      <span class="grow"></span><button type="button" class="btn primary" data-act="addEvent">${icon("plus")}일정</button></div>
    ${d.drafts.length ? `<div class="section"><h2>확인할 초안 (${d.drafts.length})</h2></div><div class="card"><ul class="list">${d.drafts.map(e => `<li><span class="badge accent">초안</span><span class="grow">${esc(e.when)} ${esc(e.title)}<div class="sub">${esc(e.note || "")}</div></span><button type="button" class="btn sm primary" data-act="confirmEvent" data-id="${e.id}">확인</button><button type="button" class="btn sm" data-act="editEvent" data-id="${e.id}" data-draft="1">고치기</button><button type="button" class="btn sm danger" data-act="deleteEvent" data-id="${e.id}">버리기</button></li>`).join("")}</ul></div>` : ""}
    ${body}`;
  view.lastEvents = [...d.events, ...d.drafts];
}
ACTS.calMode = (el) => { view.calMode = el.dataset.mode; store.set("calMode", view.calMode); route(); };
ACTS.selDay = (el) => { view.cal.sel = el.dataset.day; const [y, m] = el.dataset.day.split("-").map(Number); if (m !== view.cal.m) Object.assign(view.cal, { y, m }); route().then(() => $(`.cal button[data-day="${view.cal.sel}"]`)?.focus()); };
ACTS.moveMonth = (el) => { let { y, m } = view.cal; m += +el.dataset.n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } Object.assign(view.cal, { y, m, sel: ymd(y, m, 1) }); route(); };
ACTS.calToday = () => { view.cal = null; route(); };
ACTS.confirmEvent = async (el) => { await api(`/api/events/${el.dataset.id}/confirm`, { method: "POST" }); toast("일정에 넣었어요"); route(); };
ACTS.deleteEvent = async (el) => { if (!(await confirmBox("지우기", "이 일정을 지울까요?", "지우기", "danger solid"))) return; await api(`/api/events/${el.dataset.id}`, { method: "DELETE" }); toast("지웠어요"); route(); };
ACTS.addEvent = (el) => eventForm(null, el.dataset.day);
ACTS.editEvent = (el) => eventForm((view.lastEvents || []).find(e => e.id === +el.dataset.id));
async function eventForm(e, day) {
  const today = state.home?.today || new Date().toISOString().slice(0, 10);
  const v = e || { title: "", day: day || view.cal?.sel || today, time: "", endTime: "", location: "", note: "", remindMin: null };
  const r = await ask({
    title: e ? (e.status === "draft" ? "일정 초안 고치기" : "일정 고치기") : "일정 넣기",
    body: `<label for="f-t">무엇</label><input id="f-t" name="t" type="text" maxlength="100" required value="${esc(v.title)}">
      <label for="f-d">날짜</label><input id="f-d" name="d" type="date" required value="${esc(v.day)}">
      <div class="two"><div><label for="f-s">시작 (빼면 종일)</label><input id="f-s" name="s" type="time" value="${esc(v.time || "")}"></div><div><label for="f-e">끝</label><input id="f-e" name="e" type="time" value="${esc(v.endTime || "")}"></div></div>
      <label for="f-r">알림</label><select id="f-r" name="r">${REMIND.map(([k, n]) => `<option value="${k}" ${String(v.remindMin ?? "") === k ? "selected" : ""}>${n}</option>`).join("")}</select><p class="hint">알림은 시간이 있는 일정에만, 이 앱 화면 안에서 보여요.</p>
      <label for="f-l">어디서</label><input id="f-l" name="l" type="text" maxlength="100" value="${esc(v.location || "")}">
      <label for="f-n">메모</label><textarea id="f-n" name="n" maxlength="1000" rows="2">${esc(v.note || "")}</textarea>`,
    actions: [...(e ? [{ label: "지우기", value: "del", cls: "danger" }] : []), { label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
    onSubmit: async (f, val) => {
      if (val === "del") { await api(`/api/events/${e.id}`, { method: "DELETE" }); return "deleted"; }
      const body = { title: f.t.value, day: f.d.value, time: f.s.value || null, endTime: f.e.value || null, remindMin: f.r.value === "" ? null : +f.r.value, location: f.l.value, note: f.n.value };
      if (!body.title.trim()) { f.t.focus(); throw new Error("무엇인지 적어 주세요"); }
      return e ? api(`/api/events/${e.id}`, { method: "PATCH", body }) : api("/api/events", { method: "POST", body });
    },
  });
  if (!r) return;
  toast(r === "deleted" ? "지웠어요" : r.duplicate ? "같은 일정이 이미 있어서 새로 넣지 않았어요" : "저장했어요");
  if (r.event?.day && view.cal) { const [y, m] = r.event.day.split("-").map(Number); Object.assign(view.cal, { y, m, sel: r.event.day }); }
  route();
}

// ---------- 돈 ----------
async function viewMoney() {
  const today = state.home?.today || new Date().toISOString().slice(0, 10);
  if (!view.moneyMonth) view.moneyMonth = today.slice(0, 7);
  const [yy, mm] = view.moneyMonth.split("-").map(Number);
  const from = `${view.moneyMonth}-01`, to = addDays(mm === 12 ? ymd(yy + 1, 1, 1) : ymd(yy, mm + 1, 1), -1);
  const [s, t, dr] = await Promise.all([api("/api/money"), api(`/api/txns?from=${from}&to=${to}&status=posted`), api("/api/txns?from=2000-01-01&to=2100-12-31&status=draft")]);
  view.money = s; view.txns = [...t.txns, ...dr.txns];
  const outCats = s.byCategory.filter(c => c.kind === "out"), maxOut = Math.max(1, ...outCats.map(c => c.amount));
  const list = t.txns.filter(x => !view.moneyKind || x.kind === view.moneyKind);
  const txnLine = (x) => `<li><button type="button" class="rowbtn" data-act="editTxn" data-id="${x.id}"><span class="grow"><b>${esc(x.memo || x.category)}</b><div class="sub">${esc(x.day.slice(5).replace("-", "/"))} · ${esc(x.category)} · ${esc(x.kind === "transfer" ? `${x.accountName} → ${x.toAccountName}` : x.accountName)}${x.source === "agent" ? ` · ${esc(x.createdBy)}이(가) 적음` : x.source === "inbox" ? " · 알림에서" : ""}</div></span><span class="amount ${x.kind}">${x.kind === "in" ? "+" : x.kind === "out" ? "−" : ""}${won(x.amount)}</span></button></li>`;
  main.innerHTML = `
    <p class="note warn">${icon("shield")}<span>모두 테스트 계좌·테스트 데이터예요. 실제 은행·카드에 연결하지 않고, 송금·결제도 하지 않아요.</span></p>
    <div class="row"><span class="grow"></span><button type="button" class="btn primary" data-act="addTxn">${icon("plus")}기록</button></div>
    ${dr.txns.length ? `<div class="section"><h2>확인할 초안 (${dr.txns.length})</h2></div><div class="card"><p class="fine">알림이나 에이전트가 만든 초안이에요. 확인해야 잔액에 반영돼요.</p><ul class="list">${dr.txns.map(x => `<li><span class="badge accent">초안</span><span class="grow"><b>${esc(x.memo)}</b> <span class="amount ${x.kind}">${won(x.amount)}</span><div class="sub">${esc(x.kindName)} · ${esc(x.category)} · ${esc(x.accountName)} · ${esc(x.createdBy)}</div></span><button type="button" class="btn sm primary" data-act="confirmTxn" data-id="${x.id}">확인</button><button type="button" class="btn sm" data-act="editTxn" data-id="${x.id}">고치기</button><button type="button" class="btn sm danger" data-act="deleteTxn" data-id="${x.id}">버리기</button></li>`).join("")}</ul></div>` : ""}
    <div class="grid">
      <section class="card" aria-labelledby="h-bal"><h2 id="h-bal">잔액</h2><div class="big">${won(s.total)}</div>
        <ul class="list">${s.accounts.map(a => `<li><button type="button" class="rowbtn" data-act="editAccount" data-id="${a.id}" aria-label="${esc(a.name)} 계좌 고치기"><span class="badge">${{ cash: "현금", bank: "은행", card: "카드" }[a.type] || a.type}</span><span class="grow">${esc(a.name)}</span><span class="amount">${won(a.balance)}</span></button></li>`).join("")}</ul>
        <p class="hint">카드는 쓴 만큼 마이너스(갚을 돈)로 보여요.</p><button type="button" class="btn sm ghost" data-act="addAccount">${icon("plus")}테스트 계좌</button></section>
      <section class="card" aria-labelledby="h-month"><h2 id="h-month">이번 달</h2>
        <div class="stat"><div><span class="fine">수입</span><b class="amount in">${won(s.month.in)}</b></div><div><span class="fine">지출</span><b class="amount">${won(s.month.out)}</b></div></div>
        ${outCats.length ? `<h3 class="fine">지출 분류</h3><div class="bars">${outCats.map(c => `<div class="bar"><span>${esc(c.category)}</span><span class="track" aria-hidden="true"><span class="fill" data-w="${Math.round(c.amount * 100 / maxOut)}"></span></span><span class="amount">${won(c.amount)}</span></div>`).join("")}</div>` : emptyBox("이번 달 지출이 없어요")}
      </section>
    </div>
    <div class="section"><button type="button" class="iconbtn" data-act="moneyMonth" data-n="-1" aria-label="이전 달">${icon("back")}</button><h2 aria-live="polite">${yy}년 ${mm}월 장부</h2><button type="button" class="iconbtn" data-act="moneyMonth" data-n="1" aria-label="다음 달">${icon("next")}</button></div>
    <div class="chips" role="group" aria-label="종류">${[["", "전체"], ["out", "지출"], ["in", "수입"], ["transfer", "이체"]].map(([k, n]) => `<button type="button" class="chip" data-act="moneyKind" data-kind="${k}" aria-pressed="${view.moneyKind === k}">${n}</button>`).join("")}</div>
    <div class="card">${list.length ? `<ul class="list">${list.map(txnLine).join("")}</ul>` : emptyBox("이 달에 기록이 없어요", "", `<button type="button" class="btn sm" data-act="addTxn">기록하기</button>`)}</div>`;
}
ACTS.moneyMonth = (el) => { let [y, m] = view.moneyMonth.split("-").map(Number); m += +el.dataset.n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } view.moneyMonth = `${y}-${pad(m)}`; route(); };
ACTS.moneyKind = (el) => { view.moneyKind = el.dataset.kind; route(); };
ACTS.confirmTxn = async (el) => { await api(`/api/txns/${el.dataset.id}/confirm`, { method: "POST" }); toast("장부에 반영했어요"); route(); };
ACTS.deleteTxn = async (el) => { if (!(await confirmBox("지우기", "이 기록을 지울까요?", "지우기", "danger solid"))) return; await api(`/api/txns/${el.dataset.id}`, { method: "DELETE" }); toast("지웠어요"); route(); };
ACTS.addTxn = () => txnForm(null);
ACTS.editTxn = (el) => txnForm(view.txns.find(x => x.id === +el.dataset.id));
ACTS.addAccount = async () => {
  const r = await ask({ title: "테스트 계좌 추가", body: `<label for="f-n">이름</label><input id="f-n" name="n" type="text" maxlength="30" required>
    <label for="f-t">종류</label><select id="f-t" name="t"><option value="bank">은행</option><option value="card">카드</option><option value="cash">현금</option></select>
    <label for="f-o">시작 잔액</label><input id="f-o" name="o" type="text" inputmode="numeric" value="0"><p class="hint">이름 뒤에 “(테스트)”가 붙어요. 실제 계좌 번호는 넣지 마세요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "추가", value: "ok", cls: "primary" }], onSubmit: (f) => api("/api/accounts", { method: "POST", body: { name: f.n.value, type: f.t.value, opening: f.o.value } }) });
  if (r) route();
};
async function txnForm(x) {
  const s = view.money || await api("/api/money");
  const today = state.home?.today || new Date().toISOString().slice(0, 10);
  const v = x || { kind: "out", amount: "", day: today, accountId: null, toAccountId: null, category: "", memo: "" };
  const accOpts = (sel) => s.accounts.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("");
  const catOpts = (kind, sel) => `<option value="">자동 (내용으로 짐작)</option>` + (s.cats[kind] || []).map(c => `<option ${c === sel ? "selected" : ""}>${esc(c)}</option>`).join("");
  const r = await ask({
    title: x ? (x.status === "draft" ? "초안 고치기" : "기록 고치기") : "돈 기록",
    body: `<div class="seg" role="group" aria-label="종류">${[["out", "지출"], ["in", "수입"], ["transfer", "이체"]].map(([k, n]) => `<button type="button" data-kind="${k}" aria-pressed="${v.kind === k}">${n}</button>`).join("")}</div><input type="hidden" name="k" value="${v.kind}">
      <div class="two"><div><label for="f-a">금액</label><input id="f-a" name="a" type="text" inputmode="numeric" required placeholder="9,000 · 9천" value="${esc(v.amount)}"></div><div><label for="f-d">날짜</label><input id="f-d" name="d" type="date" required value="${esc(v.day)}"></div></div>
      <label for="f-m">내용</label><input id="f-m" name="m" type="text" maxlength="60" value="${esc(v.memo)}" placeholder="점심 · 택시 · 월급">
      <label for="f-acc" id="l-acc">계좌</label><select id="f-acc" name="acc">${accOpts(v.accountId)}</select>
      <div id="w-to" ${v.kind === "transfer" ? "" : "hidden"}><label for="f-to">받는 계좌</label><select id="f-to" name="to">${accOpts(v.toAccountId)}</select></div>
      <div id="w-cat" ${v.kind === "transfer" ? "hidden" : ""}><label for="f-c">분류</label><select id="f-c" name="c">${catOpts(v.kind, v.category)}</select></div>`,
    actions: [...(x ? [{ label: "지우기", value: "del", cls: "danger" }] : []), { label: "취소", value: "cancel" }, { label: x?.status === "draft" ? "저장 (초안 그대로)" : "저장", value: "ok", cls: "primary" }],
    onOpen: (dlg) => {
      for (const b of $$(".seg button", dlg)) b.onclick = () => {
        $$(".seg button", dlg).forEach(o => o.setAttribute("aria-pressed", String(o === b)));
        const k = b.dataset.kind; dlg.querySelector("[name=k]").value = k;
        $("#w-to", dlg).hidden = k !== "transfer"; $("#w-cat", dlg).hidden = k === "transfer";
        $("#l-acc", dlg).textContent = k === "transfer" ? "보내는 계좌" : "계좌";
        $("#f-c", dlg).innerHTML = catOpts(k, "");
      };
    },
    onSubmit: async (f, val) => {
      if (val === "del") { await api(`/api/txns/${x.id}`, { method: "DELETE" }); return "deleted"; }
      const body = { kind: f.k.value, amount: f.a.value, day: f.d.value, memo: f.m.value, accountId: +f.acc.value, toAccountId: f.k.value === "transfer" ? +f.to.value : null, category: f.k.value === "transfer" ? "" : f.c.value };
      return x ? api(`/api/txns/${x.id}`, { method: "PATCH", body }) : api("/api/txns", { method: "POST", body });
    },
  });
  if (r) { toast(r === "deleted" ? "지웠어요" : "저장했어요"); route(); }
}

// ---------- 알림함 ----------
async function viewInbox() {
  const d = await api(`/api/inbox?${new URLSearchParams({ ...(view.inboxCat ? { category: view.inboxCat } : {}), ...(view.inboxUnread ? { unread: "1" } : {}) })}`);
  view.inboxItems = d.items; view.inboxCats = d.cats;
  updateBadges({ inbox: d.summary });
  const cats = [["", "전체"], ...Object.entries(d.cats)];
  main.innerHTML = `
    <p class="note">${icon("inbox")}<span>메일·결제·문자를 <b>가져온 것처럼 보이는 테스트 알림</b>이에요. 실제 메일·문자·은행에는 접속하지 않고, 답장·삭제도 보내지 않아요.</span></p>
    <div class="row"><button type="button" class="btn primary" data-act="simulate">${icon("plus")}테스트 알림 받기</button><button type="button" class="btn" data-act="readAll" ${d.summary.unread ? "" : "disabled"}>모두 읽음</button></div>
    <div class="section"><div class="chips" role="group" aria-label="분류">${cats.map(([k, n]) => `<button type="button" class="chip" data-act="inboxFilter" data-cat="${k}" aria-pressed="${view.inboxCat === k}">${esc(n)}${k ? ` ${d.summary.byCategory.find(c => c.key === k)?.count || ""}` : ""}</button>`).join("")}</div>
      <label class="row fine"><input type="checkbox" class="switch" id="unreadonly" ${view.inboxUnread ? "checked" : ""}> 안 읽은 것만</label></div>
    <div class="card">${d.items.length ? `<ul class="list">${d.items.map(i => `<li><button type="button" class="inboxitem ${i.read ? "read" : ""}" data-act="openInbox" data-id="${i.id}" aria-label="${i.read ? "" : "안 읽음, "}${esc(i.sender)}: ${esc(i.subject)}"><span class="unread" aria-hidden="true"></span><span class="grow"><span class="row"><span class="subj">${esc(i.subject)}</span><span class="badge">${esc(i.categoryName)}</span>${i.draftTxn ? `<span class="badge accent">장부 초안</span>` : ""}${i.draftEvent ? `<span class="badge accent">일정 초안</span>` : ""}</span><span class="body">${esc(i.sender)} · ${esc(i.body)}</span></span><span class="fine">${ago(i.ts)}</span></button></li>`).join("")}</ul>`
      : emptyBox(view.inboxCat || view.inboxUnread ? "조건에 맞는 알림이 없어요" : "알림이 없어요", "“테스트 알림 받기”를 눌러 보세요")}</div>`;
  $("#unreadonly").onchange = (e) => { view.inboxUnread = e.target.checked; route(); };
}
ACTS.inboxFilter = (el) => { view.inboxCat = el.dataset.cat; route(); };
ACTS.simulate = async () => { const r = await api("/api/inbox/simulate", { method: "POST" }); toast(`새 테스트 알림: ${r.item.subject} (${r.item.categoryName})`); route(); };
ACTS.readAll = async () => { const r = await api("/api/inbox/read-all", { method: "POST" }); toast(`${r.read}개를 읽음으로 바꿨어요`); route(); };
ACTS.openInbox = async (el) => {
  let i = view.inboxItems.find(x => x.id === +el.dataset.id); if (!i) return;
  if (!i.read) { i = (await api(`/api/inbox/${i.id}`, { method: "PATCH", body: { read: true } })).item; }
  const cats = view.inboxCats;
  const r = await ask({
    title: i.subject,
    body: `<p class="fine">${esc(i.sender)} · ${esc(i.channelName)} · ${fullTime(i.ts)}</p><p class="msgbody">${esc(i.body)}</p>
      <label for="f-c">분류</label><select id="f-c" name="c">${Object.entries(cats).map(([k, n]) => `<option value="${k}" ${k === i.category ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
      ${i.draftTxn ? `<p class="fine">이 알림으로 만든 장부 초안이 있어요 → <a href="#/money" data-close>돈 탭에서 확인</a></p>` : ""}
      ${i.draftEvent ? `<p class="fine">이 알림으로 만든 일정 초안이 있어요 → <a href="#/schedule" data-close>일정 탭에서 확인</a></p>` : ""}
      <p class="hint">초안은 확인해야 장부·일정에 들어가요. 이 앱은 알림에 답장하거나 지우지 않아요.</p>`,
    actions: [
      ...(i.canDraftTxn && !i.draftTxn ? [{ label: "장부 초안 만들기", value: "txn" }] : []),
      ...(i.canDraftEvent && !i.draftEvent ? [{ label: "일정 초안 만들기", value: "event" }] : []),
      { label: "안 읽음으로", value: "unread" }, { label: "닫기", value: "ok", cls: "primary" }],
    onOpen: (dlg) => { for (const a of $$("[data-close]", dlg)) a.onclick = () => dlg.close(); },
    onSubmit: async (f, val) => {
      if (f.c.value !== i.category) await api(`/api/inbox/${i.id}`, { method: "PATCH", body: { category: f.c.value } });
      if (val === "unread") await api(`/api/inbox/${i.id}`, { method: "PATCH", body: { read: false } });
      if (val === "txn" || val === "event") return api(`/api/inbox/${i.id}/draft`, { method: "POST", body: { type: val } });
      return val;
    },
  });
  if (r?.txn) toast(`장부 초안: ${r.txn.memo} ${won(r.txn.amount)}`, { action: "돈 탭에서 확인", onAction: () => { location.hash = "#/money"; } });
  if (r?.event) toast(`일정 초안: ${r.event.when} ${r.event.title}`, { action: "일정 탭에서 확인", onAction: () => { location.hash = "#/schedule"; } });
  route();
};

// ---------- 설정 ----------
async function viewSettings() {
  const rows = [
    ["#/settings/account", "user", "계정", "이름 · 패스키 · 비밀번호 · 로그인된 기기 · 내보내기 · 탈퇴"],
    ["#/settings/sharing", "shield", "정보 공유 · 말하는 곳", "에이전트 별로 볼 수 있는 정보와 말할 수 있는 채널, 주제 규칙"],
    ["#/settings/audit", "list", "기록", "권한 변경 · 에이전트가 바꾼 것(전/후·승인) · 거부 · 막힌 말"],
    ["#/settings/personal", "user", "개인정보", "이름·생일·주소·연락처 (허락한 에이전트만 봐요)"],
    ["#/settings/display", "sun", "화면", "밝기 · 글자 크기"],
    ["#/settings/legacy", "list", "기존 허브 기록", "예전 허브(chtr)에서 복사해 온 채널·단톡·개인톡 글 (읽기만)"],
    ...PARITY_SETTINGS,
  ];
  main.innerHTML = `<div class="card"><ul class="list">${rows.map(([h, i, t, s]) => `<li><a class="rowbtn" href="${h}">${icon(i)}<span class="grow"><b>${t}</b><div class="sub">${s}</div></span>${icon("next")}</a></li>`).join("")}</ul></div>
    <div class="section"><h2>데이터</h2></div>
    <div class="card"><p class="fine">일정·장부·알림·에이전트·대화·기록을 처음 상태로 되돌려요. 계정은 그대로예요.</p><div class="row"><button type="button" class="btn" data-act="reset" data-demo="1">${icon("reset")}체험 데이터로 되돌리기</button><button type="button" class="btn danger" data-act="reset" data-demo="0">모두 비우기</button></div></div>
    <div class="section"><h2>정책</h2></div>
    <div class="card"><div class="row"><a class="btn sm" href="/privacy.html" target="_blank" rel="noopener">개인정보 처리방침</a><a class="btn sm" href="/terms.html" target="_blank" rel="noopener">이용약관</a></div></div>
    <div class="card"><button type="button" class="btn" data-act="logout">${icon("lock")}로그아웃</button></div>`;
}
ACTS.reset = async (el) => {
  const demo = el.dataset.demo === "1";
  const r = await ask({ title: demo ? "체험 데이터로 되돌리기" : "모두 비우기", body: `<p>${demo ? "체험 데이터" : "빈 상태"}로 돌아가요. 지금 데이터와 기록은 지워져요(계정은 그대로). 계속하려면 <b>초기화</b>라고 적어 주세요.</p><label for="f-x">확인</label><input id="f-x" name="x" type="text" autocomplete="off">`,
    actions: [{ label: "취소", value: "cancel" }, { label: "초기화", value: "ok", cls: "danger solid" }],
    onSubmit: (f) => { if (f.x.value.trim() !== "초기화") throw new Error("“초기화”라고 적어 주세요"); return api("/api/reset", { method: "POST", body: { confirm: "초기화", demo } }); } });
  if (r) { view.cal = null; toast("되돌렸어요"); location.hash = "#/"; route(); }
};
ACTS.logout = async () => { await api("/api/auth/logout", { method: "POST" }); state.me = null; showAuth(); };

// ---------- 계정 ----------
async function viewAccount() {
  const d = await api("/api/auth/account"), u = d.user;
  main.innerHTML = `
    <section class="card" aria-labelledby="h-me"><h2 id="h-me">${icon("user")}${esc(u.name)}</h2>
      <p class="fine">가입 ${fullTime(u.createdAt)}${u.login ? ` · 아이디 ${esc(u.login)}` : ""}</p><button type="button" class="btn sm" data-act="renameMe">이름 바꾸기</button></section>
    <section class="card" aria-labelledby="h-pk"><h2 id="h-pk">${icon("key")}패스키</h2>
      ${d.passkeys.length ? `<ul class="list">${d.passkeys.map(p => `<li><span class="grow">${esc(p.name)}<div class="sub">만듦 ${fullTime(p.createdAt)} · 마지막 사용 ${p.lastUsed ? ago(p.lastUsed) : "없음"}</div></span><button type="button" class="btn sm danger" data-act="delPasskey" data-id="${esc(p.id)}">지우기</button></li>`).join("")}</ul>` : emptyBox("패스키가 없어요", "패스키를 만들면 비밀번호 없이 지문·얼굴로 로그인해요")}
      <button type="button" class="btn sm primary passkeyonly" data-act="addPasskey">${icon("plus")}이 기기에 패스키 만들기</button></section>
    <section class="card" aria-labelledby="h-pw"><h2 id="h-pw">${icon("lock")}비밀번호</h2><p class="fine">${u.hasPassword ? "설정돼 있어요." : "없어요 (패스키로만 로그인)."}</p><button type="button" class="btn sm" data-act="setPassword" data-has="${u.hasPassword ? 1 : 0}" data-login="${esc(u.login || "")}">${u.hasPassword ? "비밀번호 바꾸기" : "아이디·비밀번호 만들기"}</button></section>
    <section class="card" aria-labelledby="h-dev"><h2 id="h-dev">로그인된 기기</h2>
      <ul class="list">${d.sessions.map(s => `<li><span class="grow">${esc(s.ua)} ${s.current ? `<span class="badge ok">지금 이 기기</span>` : ""}<div class="sub">로그인 ${fullTime(s.createdAt)} · 마지막 ${ago(s.lastAt)}</div></span>${s.current ? "" : `<button type="button" class="btn sm" data-act="endSession" data-id="${esc(s.id)}">로그아웃</button>`}</li>`).join("")}</ul>
      ${d.sessions.length > 1 ? `<button type="button" class="btn sm danger" data-act="endOthers">다른 기기 모두 로그아웃</button>` : ""}</section>
    <section class="card" aria-labelledby="h-cons"><h2 id="h-cons">동의 내역</h2><ul class="list">${d.consents.map(c => `<li><span class="grow">${{ terms: "이용약관", privacy: "개인정보 처리방침", age14: "만 14세 이상" }[c.kind] || esc(c.kind)} · ${esc(c.version)}</span><time class="fine">${fullTime(c.ts)}</time></li>`).join("")}</ul></section>
    <section class="card" aria-labelledby="h-data"><h2 id="h-data">내 데이터</h2><p class="fine">계정·일정·장부·알림·에이전트·대화·기록을 JSON 파일로 받아요(에이전트 코드·비밀값은 빼고).</p><div class="row"><button type="button" class="btn" data-act="exportData">내보내기</button></div>
      <p class="fine">탈퇴하면 모든 데이터와 계정이 바로 지워지고 되돌릴 수 없어요.</p><button type="button" class="btn danger" data-act="deleteAccount">탈퇴</button></section>`;
}
ACTS.renameMe = async () => { const ok = await ask({ title: "이름 바꾸기", body: `<label for="f-n">이름</label><input id="f-n" name="n" type="text" maxlength="30" value="${esc(state.me?.name || "")}">`, actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }], onSubmit: (f) => api("/api/auth/account", { method: "PATCH", body: { name: f.n.value } }) }); if (ok) { state.me = ok.user; route(); } };
ACTS.addPasskey = async () => {
  const o = await api("/api/auth/passkeys/options", { method: "POST" });
  const credential = await passkeyCreate(o.publicKey).catch(e => { throw new Error(pkError(e)); });
  await api("/api/auth/passkeys/finish", { method: "POST", body: { challengeId: o.challengeId, credential } });
  toast("패스키를 만들었어요"); route();
};
ACTS.delPasskey = async (el) => { if (!(await confirmBox("패스키 지우기", "이 패스키로는 더 로그인할 수 없어요.", "지우기", "danger solid"))) return; await api(`/api/auth/passkeys/${el.dataset.id}`, { method: "DELETE" }); toast("지웠어요"); route(); };
ACTS.setPassword = async (el) => {
  const has = el.dataset.has === "1";
  const r = await ask({ title: has ? "비밀번호 바꾸기" : "아이디·비밀번호 만들기",
    body: `${has ? `<label for="f-cur">지금 비밀번호</label><input id="f-cur" name="cur" type="password" autocomplete="current-password">` : `<label for="f-lg">아이디</label><input id="f-lg" name="lg" type="text" autocomplete="username" autocapitalize="none" value="${esc(el.dataset.login)}">`}
      <label for="f-pw">새 비밀번호 (8자 이상)</label><input id="f-pw" name="pw" type="password" autocomplete="new-password"><label for="f-pw2">한 번 더</label><input id="f-pw2" name="pw2" type="password" autocomplete="new-password">
      <p class="hint">바꾸면 다른 기기는 로그아웃돼요.</p>`,
    actions: [{ label: "취소", value: "cancel" }, { label: "저장", value: "ok", cls: "primary" }],
    onSubmit: (f) => { if (f.pw.value !== f.pw2.value) throw new Error("두 번 적은 비밀번호가 달라요"); return api("/api/auth/password", { method: "PUT", body: { current: f.cur?.value, login: f.lg?.value, password: f.pw.value } }); } });
  if (r) { toast("저장했어요"); route(); }
};
ACTS.endSession = async (el) => { await api(`/api/auth/sessions/${el.dataset.id}`, { method: "DELETE" }); toast("그 기기를 로그아웃했어요"); route(); };
ACTS.endOthers = async () => { const r = await api("/api/auth/sessions", { method: "DELETE" }); toast(`${r.removed}개 기기를 로그아웃했어요`); route(); };
ACTS.exportData = async () => {
  const [acc, data] = await Promise.all([api("/api/auth/export"), api("/api/export")]);
  const blob = new Blob([JSON.stringify({ ...data, ...acc }, null, 2)], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `atrium-내데이터-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast("내 데이터를 내려받았어요");
};
ACTS.deleteAccount = async () => {
  const r = await ask({ title: "탈퇴", body: `<p>계정과 <b>모든 데이터</b>(일정·장부·알림·에이전트 연결·대화·기록)가 바로 지워지고 되돌릴 수 없어요. 먼저 내보내기를 해 두세요. 계속하려면 <b>탈퇴</b>라고 적어 주세요.</p><label for="f-x">확인</label><input id="f-x" name="x" type="text" autocomplete="off">`,
    actions: [{ label: "취소", value: "cancel" }, { label: "탈퇴", value: "ok", cls: "danger solid" }],
    onSubmit: (f) => { if (f.x.value.trim() !== "탈퇴") throw new Error("“탈퇴”라고 적어 주세요"); return api("/api/auth/delete", { method: "POST", body: { confirm: "탈퇴" } }); } });
  if (r) { state.me = null; toast("탈퇴했어요"); showAuth(); }
};

// 쓰기 동작의 전/후 · 승인한 사람 (에이전트가 바꾼 것)
const AUDIT_FIELDS = { title: "제목", day: "날짜", time: "시간", endTime: "끝", location: "장소", amount: "금액", memo: "메모", category: "분류" };
function auditChange(x) {
  if (!("before" in x) && !x.approvedBy) return "";
  const keys = [...new Set([...Object.keys(x.before || {}), ...Object.keys(x.after || {})])].filter(k => AUDIT_FIELDS[k]);
  const val = (o, k) => o && o[k] != null && o[k] !== "" ? String(o[k]) : "—";
  const rows = keys.filter(k => val(x.before, k) !== val(x.after, k)).map(k => `<span>${esc(AUDIT_FIELDS[k])}: ${x.before ? `<s>${esc(val(x.before, k))}</s> → ` : ""}${esc(val(x.after, k))}</span>`);
  return `<div class="sub change">${x.before === null ? `<span class="badge">새로 추가</span>` : ""}${rows.join(" · ")}${x.approvedBy ? ` <span class="badge ok">승인: ${esc(x.approvedBy)}</span>` : ""}</div>`;
}
ACTS.auditFor = (el) => { view.auditAgent = String(el.dataset.id); view.auditFilter = ""; location.hash = "#/settings/audit"; };
async function viewAudit(_, qs) {
  await ensureAgents();
  if (qs.get("result") === "denied") view.auditFilter = "denied";
  const params = () => new URLSearchParams({ limit: "60", ...(view.auditFilter === "denied" ? { result: "denied" } : view.auditFilter === "blocked" ? { action: "message.blocked" } : view.auditFilter === "changes" ? { changes: "1" } : view.auditFilter ? { actor: view.auditFilter } : {}), ...(view.auditAgent ? { agent: view.auditAgent } : {}) });
  const d = await api(`/api/audit?${params()}`);
  const line = (x) => `<li><span class="badge ${x.result === "denied" ? "danger" : x.actor === "agent" ? "accent" : ""}">${x.result === "denied" ? (x.action === "message.blocked" ? "막힘" : "거부") : x.actor === "agent" ? "허용" : x.actor === "owner" ? "나" : "앱"}</span>
    <span class="grow"><b>${esc(x.actor === "agent" ? x.actorName : x.actor === "owner" ? "나" : "앱")}</b> · ${esc(ACTION[x.action] || x.action)}<div class="sub">${esc(x.detail)}</div>${auditChange(x)}</span><time class="fine" datetime="${new Date(x.ts).toISOString()}" title="${esc(fullTime(x.ts))}">${ago(x.ts)}</time></li>`;
  main.innerHTML = `
    <p class="note">${icon("list")}<span>권한을 바꾼 것, 에이전트가 무엇을 보거나 고쳤는지, 막힌 접근과 막힌 말이 남아요. 에이전트가 본 <b>내용</b>은 남기지 않아요. 기록은 고칠 수 없고 1년 뒤 지워져요.</span></p>
    <div class="section"><div class="seg scroll" role="group" aria-label="무엇">${[["", "전체"], ["changes", "바뀐 것"], ["agent", "에이전트"], ["owner", "나"], ["denied", "거부"], ["blocked", "막힌 말"]].map(([k, n]) => `<button type="button" data-act="auditFilter" data-f="${k}" aria-pressed="${view.auditFilter === k}">${n}</button>`).join("")}</div>
      <label class="sr" for="auditagent">에이전트</label><select id="auditagent" class="grow"><option value="">모든 에이전트</option>${state.agents.map(a => `<option value="${a.id}" ${String(a.id) === view.auditAgent ? "selected" : ""}>${esc(a.name)}${a.status === "disconnected" ? " (해제)" : ""}</option>`).join("")}</select></div>
    <div class="card">${d.items.length ? `<ul class="list" id="auditlist">${d.items.map(line).join("")}</ul>${d.items.length === 60 ? `<button type="button" class="btn sm wide" data-act="auditMore" data-before="${d.items.at(-1).id}">더 보기</button>` : ""}` : emptyBox("기록이 없어요")}</div>`;
  $("#auditagent").onchange = (e) => { view.auditAgent = e.target.value; route(); };
  ACTS.auditMore = async (el) => {
    const p = params(); p.set("before", el.dataset.before);
    const more = await api(`/api/audit?${p}`);
    $("#auditlist").insertAdjacentHTML("beforeend", more.items.map(line).join(""));
    if (more.items.length === 60) el.dataset.before = more.items.at(-1).id; else el.remove();
  };
}
ACTS.auditFilter = (el) => { view.auditFilter = el.dataset.f; if (location.hash.includes("?")) location.hash = "#/settings/audit"; else route(); };

// ---------- 기존 허브 기록 (읽기만) ----------
async function viewLegacy(_, qs) {
  const place = qs.get("place");
  if (!place) {
    const { places } = await api("/api/legacy/places");
    const label = { channel: "채널", room: "단톡", dm: "개인톡" };
    main.innerHTML = `<p class="note">${icon("list")}<span>예전 허브에서 <b>복사</b>해 온 글이에요. 여기서는 읽기만 하고, 예전 허브는 그대로 있어요.</span></p>
      <div class="card">${places.length ? `<ul class="list">${places.map(x => `<li><a class="rowbtn" href="#/settings/legacy?place=${encodeURIComponent(x.place)}"><span class="badge">${label[x.type] || x.type}</span><span class="grow"><b>${esc(x.name)}</b><div class="sub">${x.count}개 · ${ago(x.lastTs)}</div></span>${icon("next")}</a></li>`).join("")}</ul>` : emptyBox("가져온 기록이 없어요")}</div>`;
    return;
  }
  const d = await api(`/api/legacy/messages?place=${encodeURIComponent(place)}&limit=200`);
  const line = (x) => `<li class="msg">${av(x.name)}<div class="grow"><div class="who"><b>${esc(x.name)}</b> <time datetime="${new Date(x.ts).toISOString()}" title="${esc(fullTime(x.ts))}">${esc(fullTime(x.ts))}</time></div><div class="txt">${esc(x.text)}</div></div></li>`;
  main.innerHTML = `<p class="fine"><a href="#/settings/legacy">기록 목록</a></p><div class="card">${d.messages.length ? `<ul class="list" id="legacylist">${d.messages.map(line).join("")}</ul>${d.messages.length === 200 ? `<button type="button" class="btn sm wide" data-act="legacyMore" data-before="${d.messages[0].id}">이전 글 더 보기</button>` : ""}` : emptyBox("글이 없어요")}</div>`;
  ACTS.legacyMore = async (el) => {
    const more = await api(`/api/legacy/messages?place=${encodeURIComponent(place)}&limit=200&before=${el.dataset.before}`);
    $("#legacylist").insertAdjacentHTML("afterbegin", more.messages.map(line).join(""));
    if (more.messages.length === 200) el.dataset.before = more.messages[0].id; else el.remove();
  };
}

async function viewPersonal() {
  const { profile: p } = await api("/api/profile");
  const F = [["name", "이름"], ["birthday", "생일"], ["address", "주소"], ["phone", "연락처"], ["memo", "메모"]];
  main.innerHTML = `<p class="note warn">${icon("user")}<span>이 정보는 “개인정보 보기”를 켠 에이전트만 볼 수 있고, 볼 때마다 기록에 남아요. 필요한 것만 적으세요.</span></p>
    <form class="card" id="pform">${F.map(([k, n]) => `<label for="p-${k}">${n}</label><input id="p-${k}" name="${k}" type="text" maxlength="200" value="${esc(p[k] || "")}" autocomplete="off">`).join("")}
    <div class="row"><span class="grow"></span><button class="btn primary">저장</button></div></form>`;
  $("#pform").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/profile", { method: "PUT", body: Object.fromEntries(F.map(([k]) => [k, e.target[k].value])) }); toast("저장했어요 (기록됨)"); } catch (err) { toast(err.message, { bad: true }); }
  };
}
async function viewIntegrations() {
  const { items } = await api("/api/integrations");
  main.innerHTML = `<p class="note warn">${icon("plug")}<span>아직 연결하지 않았어요. 입력칸도 일부러 없어요. 에이전트는 “에이전트 연결”로 붙여요. 실제 연동 전에 정할 것과 최소 권한은 저장소의 <b>docs/SECURITY.md</b>에 있어요.</span></p>
    <div class="grid">${items.map(i => `<section class="card" aria-labelledby="ig-${i.key}"><h2 id="ig-${i.key}">${esc(i.name)}<span class="badge more">연결 안 함</span></h2><p class="fine">필요한 최소 권한: ${esc(i.scope)}</p><button type="button" class="btn sm" disabled>준비 중</button></section>`).join("")}</div>`;
}
function viewDisplay() {
  const theme = store.get("theme") || "", font = store.get("font") || "m";
  main.innerHTML = `<div class="card"><h2>화면 밝기</h2><div class="seg" role="group" aria-label="화면 밝기">${[["", "기기 설정"], ["light", "밝게"], ["dark", "어둡게"]].map(([k, n]) => `<button type="button" data-act="setTheme" data-v="${k}" aria-pressed="${theme === k}">${n}</button>`).join("")}</div>
    <h2 class="section">글자 크기</h2><div class="seg" role="group" aria-label="글자 크기">${[["s", "작게"], ["m", "보통"], ["l", "크게"]].map(([k, n]) => `<button type="button" data-act="setFont" data-v="${k}" aria-pressed="${font === k}">${n}</button>`).join("")}</div>
    <p class="fine">이 기기(브라우저)에만 저장돼요.</p></div>`;
}
ACTS.setTheme = (el) => { store.set("theme", el.dataset.v); applyPrefs(); route(); };
ACTS.setFont = (el) => { store.set("font", el.dataset.v); applyPrefs(); route(); };
function applyPrefs() {
  const t = store.get("theme"), f = store.get("font");
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  if (f && f !== "m") document.documentElement.dataset.font = f; else delete document.documentElement.dataset.font;
}

// ---------- 패스키 (WebAuthn) ----------
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const toB64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hasPasskey = !!(window.PublicKeyCredential && navigator.credentials);
const pkError = (e) => e?.name === "NotAllowedError" ? "패스키를 취소했거나 시간이 지났어요" : e?.name === "InvalidStateError" ? "이 기기에 이미 이 계정의 패스키가 있어요" : (e?.message || "패스키를 쓸 수 없어요");
async function passkeyCreate(pk) {
  const cred = await navigator.credentials.create({ publicKey: { ...pk, challenge: fromB64u(pk.challenge), user: { ...pk.user, id: fromB64u(pk.user.id) }, excludeCredentials: (pk.excludeCredentials || []).map(c => ({ ...c, id: fromB64u(c.id) })) } });
  return { id: cred.id, attestationObject: toB64u(cred.response.attestationObject), clientDataJSON: toB64u(cred.response.clientDataJSON), transports: cred.response.getTransports?.() || [] };
}
async function passkeyGet(pk) {
  const cred = await navigator.credentials.get({ publicKey: { ...pk, challenge: fromB64u(pk.challenge), allowCredentials: [] } });
  return { id: cred.id, clientDataJSON: toB64u(cred.response.clientDataJSON), authenticatorData: toB64u(cred.response.authenticatorData), signature: toB64u(cred.response.signature), userHandle: cred.response.userHandle ? toB64u(cred.response.userHandle) : null };
}

// ---------- 가입 · 로그인 ----------
let signupMethod = hasPasskey ? "passkey" : "password";
function authTab(which) {
  $("#tab-login").setAttribute("aria-selected", String(which === "login")); $("#tab-signup").setAttribute("aria-selected", String(which === "signup"));
  $("#loginpane").hidden = which !== "login"; $("#signuppane").hidden = which !== "signup";
  (which === "login" ? (hasPasskey ? $("#pklogin") : $("#li-login")) : $("#su-name")).focus();
}
function setMethod(m) {
  if (signupMethod === "google" && m !== "google") return; // 구글 가입 대기 중에는 방법을 바꾸지 않는다
  signupMethod = m;
  for (const b of $$("#su-method [role=radio]")) b.setAttribute("aria-checked", String(b.dataset.m === m));
  $("#su-pwbox").hidden = m !== "password"; $("#su-pkhint").hidden = m !== "passkey";
}
async function showAuth() {
  state.me = null; clearInterval(chatTimer); rtClose();
  $("#app").hidden = true; $("#lock").hidden = false; $(".skip").href = "#lock"; /* [클로드1] 점검 #50: 로그인 화면에선 보이는 #lock 으로 건너뜀 */
  if (!hasPasskey) { for (const el of $$(".passkeyonly")) el.hidden = true; setMethod("password"); } else setMethod(signupMethod);
  let s = null;
  try { s = await api("/api/auth/session"); if (s.signedIn) return startApp(s.user); if (!s.signupOpen) $("#tab-signup").hidden = true; } catch (e) { $("#loginerr").textContent = e.message; }
  for (const el of $$(".googleonly")) el.hidden = !s?.google; // 구글 로그인은 서버에 클라이언트 값이 있을 때만
  const gerr = /[?&]google=([a-z]+)/.exec(location.hash);
  if (gerr && GOOGLE_ERR[gerr[1]]) $("#loginerr").textContent = GOOGLE_ERR[gerr[1]];
  if (location.hash === "#/google-signup" && await googlePending()) return authTab("signup");
  authTab(location.hash === "#/signup" ? "signup" : "login");
}
const GOOGLE_ERR = { closed: "지금은 새 가입을 받지 않아요. 구글 계정이 연결된 사람만 로그인할 수 있어요", cancel: "구글 로그인을 취소했어요", token: "구글에서 확인을 받지 못했어요. 다시 해 주세요",
  state: "로그인 요청이 맞지 않아요. 이 화면에서 다시 눌러 주세요", expired: "시간이 지났어요. 다시 해 주세요", code: "구글에서 확인을 받지 못했어요. 다시 해 주세요", locked: "로그인을 여러 번 시도했어요. 잠시 뒤에 다시 해 주세요" };
// 구글로 처음 온 사람: 계정은 아직 안 만들었다. 기존 가입 칸의 동의 3개를 받아 /api/auth/google/signup 으로 마무리
async function googlePending() {
  let g; try { g = await api("/api/auth/google/pending"); } catch { $("#loginerr").textContent = GOOGLE_ERR.expired; return false; }
  signupMethod = "google";
  for (const el of [...$$(".googleonly"), $("#su-method"), $("#su-pwbox"), $("#su-pkhint")]) el.hidden = true;
  const note = $("#su-google"); note.hidden = false;
  note.textContent = `구글 계정 ${g.email} 으로 가입해요. 아래에서 이름을 확인하고 동의해 주세요.`;
  if (g.name && !$("#su-name").value) $("#su-name").value = g.name;
  $("#tab-login").hidden = true;
  return true;
}
$("#tab-login").onclick = () => authTab("login");
$("#tab-signup").onclick = () => authTab("signup");
for (const b of $$("#su-method [role=radio]")) b.onclick = () => setMethod(b.dataset.m);
$("#c-all").onchange = (e) => { for (const id of ["c-terms", "c-privacy", "c-age"]) $("#" + id).checked = e.target.checked; };
for (const id of ["c-terms", "c-privacy", "c-age"]) $("#" + id).onchange = () => { $("#c-all").checked = ["c-terms", "c-privacy", "c-age"].every(x => $("#" + x).checked); };
$("#pklogin").onclick = async () => {
  const err = $("#loginerr"); err.textContent = ""; $("#pklogin").disabled = true;
  try {
    const o = await api("/api/auth/login/passkey/options", { method: "POST" });
    const credential = await passkeyGet(o.publicKey).catch(e => { throw new Error(pkError(e)); });
    const r = await api("/api/auth/login/passkey/finish", { method: "POST", body: { challengeId: o.challengeId, credential } });
    startApp(r.user);
  } catch (e) { err.textContent = e.message; } finally { $("#pklogin").disabled = false; }
};
$("#loginform").onsubmit = async (e) => {
  e.preventDefault();
  const err = $("#loginerr"); err.textContent = "";
  if (!$("#li-login").value.trim() || !$("#li-pw").value) { err.textContent = "아이디와 비밀번호를 적어 주세요"; return; }
  $("#loginbtn").disabled = true;
  try { const r = await api("/api/auth/login/password", { method: "POST", body: { login: $("#li-login").value, password: $("#li-pw").value } }); $("#li-pw").value = ""; startApp(r.user); }
  catch (x) { err.textContent = x.message; $("#li-pw").select(); } finally { $("#loginbtn").disabled = false; }
};
$("#signupform").onsubmit = async (e) => {
  e.preventDefault();
  const err = $("#signuperr"); err.textContent = "";
  const name = $("#su-name").value.trim(), consent = { terms: $("#c-terms").checked, privacy: $("#c-privacy").checked, age14: $("#c-age").checked }, demo = $("#su-demo").checked;
  if (!name) { err.textContent = "이름(별명)을 적어 주세요"; return $("#su-name").focus(); }
  if (!consent.terms || !consent.privacy || !consent.age14) { err.textContent = "필수 항목 3개에 동의해야 가입할 수 있어요"; return $("#c-terms").focus(); }
  $("#signupbtn").disabled = true;
  try {
    let r;
    if (signupMethod === "google") {
      r = await api("/api/auth/google/signup", { method: "POST", body: { name, consent, demo } });
    } else if (signupMethod === "passkey") {
      const o = await api("/api/auth/signup/passkey/options", { method: "POST", body: { name, consent, demo } });
      const credential = await passkeyCreate(o.publicKey).catch(x => { throw new Error(pkError(x)); });
      r = await api("/api/auth/signup/passkey/finish", { method: "POST", body: { challengeId: o.challengeId, credential } });
    } else {
      if ($("#su-pw").value !== $("#su-pw2").value) throw new Error("두 번 적은 비밀번호가 달라요");
      r = await api("/api/auth/signup/password", { method: "POST", body: { name, login: $("#su-login").value, password: $("#su-pw").value, consent, demo } });
    }
    $("#su-pw").value = $("#su-pw2").value = "";
    startApp(r.user, true);
  } catch (x) { err.textContent = x.message; } finally { $("#signupbtn").disabled = false; }
};
async function startApp(user, fresh = false) {
  state.me = user; rtOpen();
  $("#lock").hidden = true; $("#app").hidden = false; $(".skip").href = "#main";
  if (user.needsConsent) await consentAgain();
  route.first = true;
  if (location.hash === "#/signup" || location.hash === "#/google-signup" || location.hash.startsWith("#/login")) location.hash = "#/";
  route();
  if (fresh) toast(`${user.name}님, 가입했어요. 에이전트를 연결해 보세요`, { action: "에이전트 연결", onAction: () => ACTS.connectAgent() });
}
async function consentAgain() {
  await ask({ title: "약관·처리방침이 바뀌었어요", body: `<p>새 <a href="/terms.html" target="_blank" rel="noopener">이용약관</a>과 <a href="/privacy.html" target="_blank" rel="noopener">개인정보 처리방침</a>을 읽고 동의해 주세요. 동의하지 않으면 설정 → 계정에서 탈퇴할 수 있어요.</p>`,
    actions: [{ label: "동의해요", value: "ok", cls: "primary" }], onSubmit: () => api("/api/auth/consent", { method: "POST", body: { terms: true, privacy: true } }) });
}
// 1분마다 홈 요약(알림 수 · 일정 알림)만 새로 (화면이 보일 때만)
async function refreshHome() { try { const h = await api("/api/home"); state.home = h; updateBadges(h); remindToasts(h.reminders); } catch {} }
setInterval(() => { if (state.me && !document.hidden) refreshHome(); }, 60000);

// ---------- 실시간(#26): WebSocket /api/ws 가 "바뀌었어요"만 알려 주면 HTTP 로 다시 가져온다 ----------
// 소켓이 끊겨 있으면 화면마다의 4초 폴링이 그대로 대체 길. 소켓이 살아 있으면 폴링은 30초에 한 번만.
const RT = { ws: null, live: false, retry: 0, timer: null };
window.atriumLive = () => RT.live;
function rtOpen() {
  RT.timer = null;
  if (RT.ws || !state.me || !("WebSocket" in window)) return;
  let ws; try { ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/api/ws"); } catch { return rtLater(); }
  RT.ws = ws;
  ws.onopen = () => { if (RT.ws === ws) { RT.live = true; RT.retry = 0; } };
  ws.onmessage = (e) => {
    let m = null; try { m = JSON.parse(e.data); } catch {}
    if (m?.type !== "changed") return;
    window.dispatchEvent(new CustomEvent("atrium:changed", { detail: m.what || [] }));
    if (!document.hidden) refreshHome();
  };
  ws.onclose = () => { if (RT.ws !== ws) return; RT.ws = null; RT.live = false; rtLater(); };
  ws.onerror = () => { try { ws.close(); } catch {} };
}
function rtLater() { clearTimeout(RT.timer); if (!state.me) return; RT.timer = setTimeout(rtOpen, Math.min(60000, 2000 * 2 ** RT.retry++)); }
function rtClose() { clearTimeout(RT.timer); const ws = RT.ws; RT.ws = null; RT.live = false; try { ws?.close(1000); } catch {} }
setInterval(() => { if (state.me && !RT.ws && !document.hidden && !RT.timer) rtOpen(); }, 15000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.me && !RT.ws) rtOpen(); });
/** 화면 폴링 도우미: 소켓이 살아 있으면 n 번 중 1번(약 30초)만 */
let rtTick = 0;
window.atriumSkipPoll = () => RT.live && (++rtTick % 8 !== 0);

applyPrefs();
new MutationObserver(() => { if (document.querySelector("[style-h]")) applyBars(document); }).observe(document.body, { childList: true, subtree: true });
showAuth();

// ---------- 기존 허브 기능 영역 붙이기 ----------
// addRoute(re, fn, title, tab = "more", back = "#/more"): 화면 길 (ROUTES 의 홈(/) 앞에 끼우지 않고 끝에 붙임)
const ATRIUM_KIT = {
  api, esc, icon, toast, ask, main, ACTS, reportBtn, onChanged, get state() { return state; }, view, route, av, ago, hm, fullTime, emptyBox, store,
  addRoute: (re, fn, title, tab = "more", back = "#/more") => ROUTES.push([re, fn, title, tab, back]),
  addMore: (href, ic, title, sub = "") => PARITY_MORE.push([href, ic, title, sub]),
  addSetting: (href, ic, title, sub = "") => PARITY_SETTINGS.push([href, ic, title, sub]),
};
window.Atrium = ATRIUM_KIT;
setupParity(ATRIUM_KIT);
