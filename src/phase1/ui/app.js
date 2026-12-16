// 아트리움 1단계 화면: 로그인, 에이전트 목록·추가, 권한 스위치, 대화.
// 사용자 입력은 textContent 로만 넣는다(innerHTML 안 씀).
const $ = (id) => document.getElementById(id);
const API = "/api/atrium";
const KIND_NAME = { code: "입장 코드", webhook: "웹훅", api: "API" };
const STATUS_NAME = { pending: "연결 중", connected: "연결됨", paused: "일시정지", revoked: "끊김" };

let ownerCode = "";
try { ownerCode = sessionStorage.getItem("atrium.owner") || ""; } catch {}
let meta = null;
let current = null; // 상세에서 보고 있는 에이전트

async function api(method, path, body) {
  const headers = {};
  if (ownerCode) headers["x-owner-code"] = ownerCode;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(API + path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && !path.startsWith("/agent/")) { showLogin(); throw new Error(data.error || "로그인이 필요해요"); }
  if (!res.ok || data.ok === false) throw new Error(data.error || `요청 실패(${res.status})`);
  return data;
}

function show(id) {
  for (const s of ["login", "list-view", "add-view", "code-view", "detail-view"]) $(s).hidden = s !== id;
  $("logout").hidden = id === "login";
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function when(ms) {
  if (!ms) return "응답 없음";
  const d = Math.round((Date.now() - ms) / 60000);
  if (d < 1) return "방금";
  if (d < 60) return `${d}분 전`;
  if (d < 1440) return `${Math.round(d / 60)}시간 전`;
  return new Date(ms).toLocaleDateString("ko-KR");
}
function setSwitch(btn, on) { btn.setAttribute("aria-checked", on ? "true" : "false"); }

// ---------- 로그인 ----------
function showLogin() { show("login"); $("owner-code").focus(); }
$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  ownerCode = $("owner-code").value;
  $("login-error").textContent = "";
  try {
    await loadList();
    try { sessionStorage.setItem("atrium.owner", ownerCode); } catch {}
    $("owner-code").value = "";
  } catch (err) {
    ownerCode = "";
    show("login");
    $("login-error").textContent = "코드가 맞지 않아요";
  }
});
$("logout").addEventListener("click", () => {
  ownerCode = "";
  try { sessionStorage.removeItem("atrium.owner"); } catch {}
  showLogin();
});

// ---------- 목록 ----------
async function loadList() {
  if (!meta) meta = await api("GET", "/meta");
  const { agents } = await api("GET", "/agents");
  const ul = $("agents");
  ul.replaceChildren();
  const live = agents.filter((a) => a.status !== "revoked");
  for (const a of agents) {
    const li = el("li");
    const b = el("button", "open");
    const left = el("span");
    left.append(el("div", "name", a.name), el("div", "sub", `${KIND_NAME[a.kind]} · ${when(a.lastSeenAt)}`));
    const on = a.status === "connected" && a.enabled;
    const badge = el("span", "badge" + (on ? " on" : ""), a.status === "connected" ? (a.enabled ? "켜짐" : "꺼짐") : STATUS_NAME[a.status]);
    b.append(left, badge);
    b.addEventListener("click", () => openDetail(a.id));
    li.append(b);
    ul.append(li);
  }
  $("count").textContent = live.length ? `${live.length}개 연결됨` : "";
  $("empty").hidden = agents.length > 0;
  show("list-view");
}

// ---------- 추가 ----------
function kindOf() { return document.querySelector('input[name="kind"]:checked').value; }
function syncKind() {
  for (const d of document.querySelectorAll("[data-kind]")) d.hidden = d.dataset.kind !== kindOf();
}
for (const r of document.querySelectorAll('input[name="kind"]')) r.addEventListener("change", syncKind);
$("add-preset").addEventListener("change", () => {
  const p = meta.presets.find((x) => x.id === $("add-preset").value);
  $("add-base").value = p ? p.baseUrl : "";
});
$("add-open").addEventListener("click", () => {
  $("add-form").reset();
  const sel = $("add-preset");
  sel.replaceChildren(...meta.presets.map((p) => { const o = el("option", null, p.label); o.value = p.id; return o; }));
  $("add-base").value = meta.presets[0].baseUrl;
  $("add-error").textContent = "";
  syncKind();
  show("add-view");
  $("add-name").focus();
});
$("add-cancel").addEventListener("click", () => show("list-view"));
$("add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const kind = kindOf();
  const body = { name: $("add-name").value, kind };
  if (kind === "webhook") Object.assign(body, { url: $("add-hook-url").value, header: $("add-hook-header").value, secret: $("add-hook-secret").value || undefined });
  if (kind === "api") {
    const p = meta.presets.find((x) => x.id === $("add-preset").value);
    Object.assign(body, { provider: p ? p.provider : "openai", baseUrl: $("add-base").value, model: $("add-model").value, apiKey: $("add-key").value });
  }
  $("add-submit").disabled = true;
  $("add-error").textContent = kind === "api" ? "연결 시험 중..." : "";
  try {
    const r = await api("POST", "/agents", body);
    $("add-key").value = "";
    $("add-hook-secret").value = "";
    if (r.code) showCode(r.code, () => openDetail(r.agent.id));
    else openDetail(r.agent.id);
  } catch (err) {
    $("add-error").textContent = err.message;
  } finally {
    $("add-submit").disabled = false;
  }
});

// ---------- 코드 한 번 보여 주기 ----------
let afterCode = null;
function showCode(code, next) {
  $("code-value").textContent = code;
  afterCode = next;
  show("code-view");
}
$("code-copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("code-value").textContent); $("code-copy").textContent = "복사됨"; } catch { $("code-copy").textContent = "직접 복사해 주세요"; }
});
$("code-done").addEventListener("click", () => {
  $("code-value").textContent = "";
  $("code-copy").textContent = "복사";
  const n = afterCode; afterCode = null;
  if (n) n(); else loadList();
});

// ---------- 상세 ----------
async function openDetail(id) {
  const { agent } = await api("GET", `/agents/${id}`);
  current = agent;
  renderDetail();
  show("detail-view");
  loadChat();
}
function renderDetail() {
  const a = current;
  const revoked = a.status === "revoked";
  $("d-name").textContent = a.name;
  $("d-meta").textContent = `${KIND_NAME[a.kind]} · ${STATUS_NAME[a.status]} · ${a.lastSeenAt ? "최근 응답 " + when(a.lastSeenAt) : "응답 없음"}`;
  setSwitch($("d-power"), a.enabled);
  $("d-power").disabled = revoked;
  const note = $("d-note");
  note.hidden = true;
  if (revoked) { note.hidden = false; note.textContent = "연결이 끊겼어요. 다시 쓰려면 새로 추가해 주세요."; }
  else if (!a.enabled) { note.hidden = false; note.textContent = "전원이 꺼져 있어 아래 권한이 켜져 있어도 동작하지 않아요."; }
  else if (a.status === "paused") { note.hidden = false; note.textContent = "일시정지 중이라 동작하지 않아요."; }

  const ul = $("d-scopes");
  ul.replaceChildren();
  for (const s of meta.scopes) {
    const li = el("li");
    const text = el("div");
    const lid = `scope-${s.key.replace(".", "-")}`;
    const label = el("div", null, s.label);
    label.id = lid;
    text.append(label, el("div", "hint", s.desc));
    if (!s.ready) text.append(el("div", "later", "다음 단계에서 쓸 수 있어요"));
    const sw = el("button", "switch");
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-labelledby", lid);
    setSwitch(sw, !!a.scopes[s.key]);
    sw.disabled = revoked;
    sw.addEventListener("click", () => toggleScope(s.key, sw));
    li.append(text, sw);
    ul.append(li);
  }

  $("d-hook-panel").hidden = a.kind === "api" || revoked;
  if (a.webhook) {
    $("d-hook-info").textContent = `최근 깨우기: ${a.webhook.lastStatus ?? "없음"}${a.webhook.lastAt ? " · " + when(a.webhook.lastAt) : ""}${a.webhook.hasSecret ? " · 헤더 값 저장됨" : ""}`;
    $("d-hook-url").value = a.webhook.url;
    $("d-hook-header").value = a.webhook.header;
  } else {
    $("d-hook-info").textContent = "웹훅이 없어요. 주소를 넣으면 새 메시지가 올 때 에이전트를 깨워요.";
    $("d-hook-url").value = "";
    $("d-hook-header").value = "Authorization";
  }
  $("d-hook-secret").value = "";
  $("d-hook-test").disabled = !a.webhook;

  $("d-api-panel").hidden = a.kind !== "api" || revoked;
  if (a.api) {
    $("d-api-info").textContent = `${a.api.baseUrl} · ${a.api.model}${a.api.keyLast4 ? " · 키 끝자리 " + a.api.keyLast4 : ""}`;
    $("d-api-model").value = a.api.model;
  }
  $("d-api-key").value = "";

  $("d-pause").textContent = a.status === "paused" ? "다시 켜기" : "일시정지";
  $("d-pause").disabled = revoked;
  $("d-rotate").hidden = a.kind === "api";
  $("d-rotate").disabled = revoked;
  $("d-revoke").disabled = revoked;
  $("d-chat-form").hidden = revoked;
  for (const id of ["d-chat-error", "d-hook-error", "d-api-error", "d-manage-error"]) $(id).textContent = "";
}

async function toggleScope(key, sw) {
  const next = sw.getAttribute("aria-checked") !== "true";
  setSwitch(sw, next);
  try {
    const r = await api("PUT", `/agents/${current.id}/scopes`, { scopes: { [key]: next } });
    current = r.agent;
  } catch (err) {
    setSwitch(sw, !next);
    $("d-manage-error").textContent = err.message;
  }
}
$("d-power").addEventListener("click", async () => {
  try { current = (await api("PATCH", `/agents/${current.id}`, { enabled: !current.enabled })).agent; renderDetail(); }
  catch (err) { $("d-manage-error").textContent = err.message; }
});
$("d-pause").addEventListener("click", async () => {
  const status = current.status === "paused" ? "connected" : "paused";
  try { current = (await api("PATCH", `/agents/${current.id}`, { status })).agent; renderDetail(); }
  catch (err) { $("d-manage-error").textContent = err.message; }
});
$("d-rotate").addEventListener("click", async () => {
  if (!confirm("입장 코드를 바꾸면 지금 코드는 바로 막혀요. 바꿀까요?")) return;
  try { const r = await api("POST", `/agents/${current.id}/code`); current = r.agent; showCode(r.code, () => openDetail(current.id)); }
  catch (err) { $("d-manage-error").textContent = err.message; }
});
$("d-revoke").addEventListener("click", async () => {
  if (!confirm(`${current.name} 연결을 끊을까요? 코드와 키가 지워지고 되돌릴 수 없어요.`)) return;
  try { current = (await api("POST", `/agents/${current.id}/revoke`)).agent; renderDetail(); }
  catch (err) { $("d-manage-error").textContent = err.message; }
});
$("d-hook-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = { url: $("d-hook-url").value, header: $("d-hook-header").value };
  if ($("d-hook-secret").value) body.secret = $("d-hook-secret").value;
  else if (current.webhook?.hasSecret) { $("d-hook-error").textContent = "헤더 값을 다시 넣어 주세요(저장된 값은 보여 주지 않아요)"; return; }
  try { current = (await api("PUT", `/agents/${current.id}/webhook`, body)).agent; renderDetail(); }
  catch (err) { $("d-hook-error").textContent = err.message; }
});
$("d-hook-test").addEventListener("click", async () => {
  try { const r = await api("POST", `/agents/${current.id}/wake`); current = r.agent; renderDetail(); }
  catch (err) { $("d-hook-error").textContent = err.message; }
});
$("d-api-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = { model: $("d-api-model").value };
  if ($("d-api-key").value) body.apiKey = $("d-api-key").value;
  $("d-api-error").textContent = "연결 시험 중...";
  try { current = (await api("PUT", `/agents/${current.id}/apikey`, body)).agent; renderDetail(); }
  catch (err) { $("d-api-error").textContent = err.message; }
});

// ---------- 대화 ----------
async function loadChat() {
  const ol = $("d-chat");
  ol.replaceChildren();
  try {
    const { messages } = await api("GET", `/agents/${current.id}/chat`);
    for (const m of messages) ol.append(el("li", m.role, m.text));
    if (!messages.length) ol.append(el("li", "agent", current.kind === "api" ? "메시지를 보내면 바로 답해요." : "보낸 메시지는 에이전트가 다음에 확인해요."));
    ol.scrollTop = ol.scrollHeight;
  } catch (err) { $("d-chat-error").textContent = err.message; }
}
$("d-chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const t = $("d-chat-text").value.trim();
  if (!t) return;
  $("d-chat-error").textContent = "";
  $("d-chat-text").value = "";
  try {
    await api("POST", `/agents/${current.id}/chat`, { text: t });
    await loadChat();
  } catch (err) {
    $("d-chat-text").value = t;
    $("d-chat-error").textContent = err.message;
  }
});
$("detail-back").addEventListener("click", () => loadList());

// 시작
if (ownerCode) loadList().catch(showLogin); else showLogin();
