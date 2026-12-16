// 에이전트 목록·연결·권한. 저장소는 store.js 어댑터를 받는다.
// 저장 키:
//   agent:<id>            에이전트 본문(비밀값 없음)
//   secret:<id>:apikey    API 키 암호문 { ct, iv }
//   secret:<id>:hook      웹훅 비밀값 암호문 { ct, iv }
//   code:<hash> / codeOf:<id> / legacy:<key>   입장 코드(entry-codes.js)
//   chat:<id>:<시각>      대화 기록(가려진 본문)
import { newId, encryptSecret, decryptSecret, last4 } from "./crypto.js";
import { defaultScopes, sanitizeScopePatch, checkScope, allowedScopes } from "./scopes.js";
import { toolsFor } from "./tools.js";
import { issueCode, revokeCode, hasCode, agentIdForCode, importLegacy } from "./entry-codes.js";
import { checkOutboundUrl, cleanHeaderName, buildWakePayload, sendWake } from "./webhook-guard.js";
import { validateApiConfig, testConnection, callLlm, chatWithTools, systemPrompt } from "./llm-adapter.js";
import { redactSecrets } from "./secret-scan.js";

export const KINDS = ["code", "webhook", "api"];
const MAX_NAME = 40, MAX_TEXT = 2000;

const fail = (status, error) => ({ ok: false, status, error });

function cleanName(s) {
  const n = String(s ?? "").replace(/\s+/g, " ").trim();
  if (!n || n.length > MAX_NAME) return null;
  return n;
}

export class AgentService {
  // env: { ATRIUM_KEY_SECRET, ATRIUM_CODE_PEPPER?, AGENT_CODES?, PUBLIC_HUB_URL? }
  // host(2단계): 데이터를 주는 쪽(클로드2 App DO). { listEvents, addEventDraft, moneySummary, addTxnDraft, readProfile, audit? }
  constructor({ store, env = {}, fetchImpl, now = () => Date.now(), host = null }) {
    this.store = store;
    this.host = host;
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.now = now;
  }

  get hasTools() { return !!this.host; }
  get net() { return { fetchImpl: this.fetchImpl, allowLocal: this.env.HOOK_ALLOW_LOCAL === "1" }; }
  get scopeOpts() { return { tools: this.hasTools }; }

  get pepper() { return this.env.ATRIUM_CODE_PEPPER || ""; }

  async importLegacy() {
    return importLegacy(this.store, this.env.AGENT_CODES, this.pepper, (r) => this._create(r));
  }

  async _create({ name, kind, status = "pending", legacyKey = null }) {
    const t = this.now();
    const agent = { id: newId("a"), name, kind, status, enabled: true, scopes: defaultScopes(), createdAt: t, lastSeenAt: null, legacyKey };
    await this.store.put(`agent:${agent.id}`, agent);
    return agent;
  }

  async get(id) {
    if (!/^a[0-9a-f]{12}$/.test(String(id))) return null;
    return (await this.store.get(`agent:${id}`)) || null;
  }

  async _save(agent) { await this.store.put(`agent:${agent.id}`, agent); return agent; }

  async list() {
    const rows = [...(await this.store.list({ prefix: "agent:" })).values()];
    rows.sort((a, b) => a.createdAt - b.createdAt);
    return Promise.all(rows.map((a) => this.view(a)));
  }

  // 화면·API 로 내보내는 모양. 비밀값 원문은 절대 넣지 않는다.
  async view(a) {
    const v = {
      id: a.id, name: a.name, kind: a.kind, status: a.status, enabled: a.enabled,
      scopes: { ...a.scopes }, createdAt: a.createdAt, lastSeenAt: a.lastSeenAt,
      legacy: !!a.legacyKey, hasCode: await hasCode(this.store, a.id),
    };
    if (a.webhook) v.webhook = { url: a.webhook.url, header: a.webhook.header, hasSecret: !!a.webhook.hasSecret, lastStatus: a.webhook.lastStatus ?? null, lastAt: a.webhook.lastAt ?? null };
    if (a.api) v.api = { provider: a.api.provider, baseUrl: a.api.baseUrl, model: a.api.model, keyLast4: a.api.keyLast4 || "" };
    return v;
  }

  // ---------- 만들기 ----------
  async create(body = {}) {
    const name = cleanName(body.name);
    if (!name) return fail(400, "이름을 1~40자로 적어 주세요");
    if (!KINDS.includes(body.kind)) return fail(400, "연결 방식은 code, webhook, api 중 하나예요");
    if (body.kind === "code") return this._createCode(name);
    if (body.kind === "webhook") return this._createWebhook(name, body);
    return this._createApi(name, body);
  }

  async _createCode(name) {
    const agent = await this._create({ name, kind: "code", status: "connected" });
    const code = await issueCode(this.store, agent.id, this.pepper);
    return { ok: true, status: 201, agent: await this.view(agent), code };
  }

  async _createWebhook(name, body) {
    const chk = this._checkHook(body);
    if (!chk.ok) return chk;
    const agent = await this._create({ name, kind: "webhook", status: "connected" });
    await this._writeHook(agent, chk);
    const code = await issueCode(this.store, agent.id, this.pepper);
    return { ok: true, status: 201, agent: await this.view(agent), code };
  }

  async _createApi(name, body) {
    const cfg = validateApiConfig(body, this.net);
    if (!cfg.ok) return fail(400, cfg.error);
    const apiKey = String(body.apiKey ?? "").trim();
    if (apiKey.length < 8 || apiKey.length > 400 || /\s/.test(apiKey)) return fail(400, "API 키를 확인해 주세요");
    if (!this.env.ATRIUM_KEY_SECRET) return fail(500, "서버에 ATRIUM_KEY_SECRET 이 설정되지 않았어요");
    const test = await testConnection(cfg, apiKey, this.net);
    if (!test.ok) return fail(400, "연결 시험 실패: " + test.error);
    const agent = await this._create({ name, kind: "api", status: "connected" });
    agent.api = { provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model, keyLast4: last4(apiKey) };
    agent.lastSeenAt = this.now();
    await this.store.put(`secret:${agent.id}:apikey`, await encryptSecret(apiKey, this.env.ATRIUM_KEY_SECRET, `${agent.id}:apikey`));
    await this._save(agent);
    return { ok: true, status: 201, agent: await this.view(agent) };
  }

  // ---------- 고치기 ----------
  async update(id, body = {}) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (a.status === "revoked") return fail(409, "연결이 끊긴 에이전트는 고칠 수 없어요");
    if (body.name !== undefined) {
      const n = cleanName(body.name);
      if (!n) return fail(400, "이름을 1~40자로 적어 주세요");
      a.name = n;
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== "boolean") return fail(400, "enabled 는 true/false 예요");
      a.enabled = body.enabled;
    }
    if (body.status !== undefined) {
      if (!["paused", "connected"].includes(body.status)) return fail(400, "status 는 paused 또는 connected 예요");
      a.status = body.status;
    }
    await this._save(a);
    return { ok: true, agent: await this.view(a) };
  }

  async setScopes(id, patch) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (a.status === "revoked") return fail(409, "연결이 끊긴 에이전트예요");
    const clean = sanitizeScopePatch(patch);
    if (!Object.keys(clean).length) return fail(400, "바꿀 권한이 없어요");
    a.scopes = { ...a.scopes, ...clean };
    await this._save(a);
    return { ok: true, agent: await this.view(a) };
  }

  async rotateCode(id) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (a.status === "revoked") return fail(409, "연결이 끊긴 에이전트예요");
    if (a.kind === "api") return fail(400, "API 연결은 입장 코드를 쓰지 않아요");
    const code = await issueCode(this.store, a.id, this.pepper);
    return { ok: true, agent: await this.view(a), code };
  }

  // 연결 끊기: 코드·키·웹훅 비밀값을 지우고 다시 쓸 수 없게 한다.
  async revoke(id) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    a.status = "revoked";
    a.enabled = false;
    if (a.api) a.api = { ...a.api, keyLast4: "" };
    if (a.webhook) a.webhook = { ...a.webhook, hasSecret: false };
    // 코드·키·비밀값 지우기와 상태 바꾸기를 한 번에
    await this.store.transaction(async (tx) => {
      await revokeCode(tx, a.id);
      await tx.delete(`secret:${a.id}:apikey`);
      await tx.delete(`secret:${a.id}:hook`);
      await tx.put(`agent:${a.id}`, a);
    });
    return { ok: true, agent: await this.view(a) };
  }

  // ---------- 웹훅 ----------
  _checkHook(body) {
    const chk = checkOutboundUrl(body.url);
    if (!chk.ok) return fail(400, chk.error);
    const header = cleanHeaderName(body.header);
    if (!header) return fail(400, "헤더 이름을 확인해 주세요");
    const secret = body.secret == null ? "" : String(body.secret);
    if (secret.length > 1000 || /[\r\n]/.test(secret)) return fail(400, "웹훅 비밀값을 확인해 주세요");
    return { ok: true, url: chk.url, header, secret };
  }

  async _writeHook(a, { url, header, secret }) {
    if (secret) {
      if (!this.env.ATRIUM_KEY_SECRET) throw new Error("ATRIUM_KEY_SECRET 이 없어요");
      await this.store.put(`secret:${a.id}:hook`, await encryptSecret(secret, this.env.ATRIUM_KEY_SECRET, `${a.id}:hook`));
    } else {
      await this.store.delete(`secret:${a.id}:hook`);
    }
    a.webhook = { url, header, hasSecret: !!secret, lastStatus: null, lastAt: null };
    await this._save(a);
  }

  async setWebhook(id, body = {}) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (a.status === "revoked") return fail(409, "연결이 끊긴 에이전트예요");
    if (a.kind === "api") return fail(400, "API 연결에는 웹훅이 필요 없어요");
    const chk = this._checkHook(body);
    if (!chk.ok) return chk;
    if (chk.secret && !this.env.ATRIUM_KEY_SECRET) return fail(500, "서버에 ATRIUM_KEY_SECRET 이 설정되지 않았어요");
    await this._writeHook(a, chk);
    return { ok: true, agent: await this.view(a) };
  }

  async clearWebhook(id) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    await this.store.delete(`secret:${a.id}:hook`);
    delete a.webhook;
    await this._save(a);
    return { ok: true, agent: await this.view(a) };
  }

  // 깨우기. 전원·상태가 꺼져 있으면 보내지 않는다. 실패해도 데이터는 그대로, 최근 상태만 남긴다.
  async wake(id, { messageId = null } = {}) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (!a.webhook) return fail(400, "웹훅이 없어요");
    if (a.status !== "connected" || !a.enabled) return fail(403, "꺼져 있거나 끊긴 에이전트예요");
    let secret = "";
    if (a.webhook.hasSecret) {
      const box = await this.store.get(`secret:${a.id}:hook`);
      if (box) secret = await decryptSecret(box, this.env.ATRIUM_KEY_SECRET, `${a.id}:hook`);
    }
    const payload = buildWakePayload({ agentId: a.id, messageId, hub: this.env.PUBLIC_HUB_URL || "" });
    const r = await sendWake({ url: a.webhook.url, header: a.webhook.header, secret }, payload, {
      lastWakeAt: a.webhook.lastAt || 0, now: this.now(), fetchImpl: this.fetchImpl,
    });
    if (r.status !== "throttled") {
      a.webhook = { ...a.webhook, lastStatus: r.status, lastAt: this.now() };
      await this._save(a);
    }
    const res = { ok: r.ok, status: r.ok ? 200 : r.status === "throttled" ? 429 : 502, wake: r.status, agent: await this.view(a) };
    if (!r.ok) res.error = r.status === "throttled" ? "너무 자주 깨우고 있어요. 20초 뒤에 다시 해 주세요" : `깨우기 실패(${r.status})`;
    return res;
  }

  // ---------- API 키 ----------
  async setApiKey(id, body = {}) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    if (a.kind !== "api") return fail(400, "API 연결이 아니에요");
    if (a.status === "revoked") return fail(409, "연결이 끊긴 에이전트예요");
    const cfg = validateApiConfig({
      provider: body.provider ?? a.api.provider, baseUrl: body.baseUrl ?? a.api.baseUrl, model: body.model ?? a.api.model,
    }, this.net);
    if (!cfg.ok) return fail(400, cfg.error);
    let apiKey = body.apiKey == null ? null : String(body.apiKey).trim();
    if (apiKey !== null && (apiKey.length < 8 || apiKey.length > 400 || /\s/.test(apiKey))) return fail(400, "API 키를 확인해 주세요");
    if (apiKey === null) {
      const box = await this.store.get(`secret:${a.id}:apikey`);
      if (!box) return fail(400, "API 키를 넣어 주세요");
      apiKey = await decryptSecret(box, this.env.ATRIUM_KEY_SECRET, `${a.id}:apikey`);
    }
    const test = await testConnection(cfg, apiKey, this.net);
    if (!test.ok) return fail(400, "연결 시험 실패: " + test.error);
    await this.store.put(`secret:${a.id}:apikey`, await encryptSecret(apiKey, this.env.ATRIUM_KEY_SECRET, `${a.id}:apikey`));
    a.api = { provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model, keyLast4: last4(apiKey) };
    a.lastSeenAt = this.now();
    await this._save(a);
    return { ok: true, agent: await this.view(a) };
  }

  // ---------- 대화 ----------
  async _log(agentId, role, text) {
    // 같은 밀리초에 두 줄이 들어와도 순서가 바뀌지 않게 1씩 올린다.
    const t = Math.max(this.now(), (this._lastLogT || 0) + 1);
    this._lastLogT = t;
    const key = `chat:${agentId}:${String(t).padStart(15, "0")}:${Math.random().toString(36).slice(2, 6)}`;
    await this.store.put(key, { role, text: redactSecrets(text).slice(0, MAX_TEXT), at: t });
  }

  async history(id, limit = 30) {
    const rows = [...(await this.store.list({ prefix: `chat:${id}:` })).values()];
    return rows.slice(-Math.max(1, Math.min(100, limit)));
  }

  // 주인 → API 에이전트. chat.reply 가 켜져 있어야 한다.
  async chat(id, text) {
    const a = await this.get(id);
    if (!a) return fail(404, "없는 에이전트예요");
    const t = String(text ?? "").trim();
    if (!t || t.length > MAX_TEXT) return fail(400, "메시지를 1~2000자로 적어 주세요");
    const gate = checkScope(a, "chat.reply");
    if (!gate.ok) return fail(gate.status, gate.error);
    if (a.kind !== "api") {
      // 코드·웹훅 에이전트: 기록만 남기고 웹훅이 있으면 깨운다. 답은 에이전트가 /agent/reply 로 보낸다.
      await this._log(a.id, "owner", t);
      let wake = null;
      if (a.webhook) wake = (await this.wake(a.id)).wake;
      return { ok: true, queued: true, wake };
    }
    const box = await this.store.get(`secret:${a.id}:apikey`);
    if (!box) return fail(409, "API 키가 없어요. 다시 연결해 주세요");
    const apiKey = await decryptSecret(box, this.env.ATRIUM_KEY_SECRET, `${a.id}:apikey`);
    const past = (await this.history(a.id, 10)).map((m) => ({ role: m.role === "owner" ? "user" : "assistant", content: m.text }));
    const allowed = allowedScopes(a, this.scopeOpts);
    const tools = toolsFor(allowed, this.host);
    const base = { system: systemPrompt(a, allowed), messages: [...past, { role: "user", content: t }], ...this.net };
    const r = tools.length
      ? await chatWithTools(a.api, apiKey, { ...base, tools, runTool: (tool, args) => this._runTool(a.id, tool, args) })
      : await callLlm(a.api, apiKey, base);
    if (!r.ok) return { ...fail(502, r.error), used: r.used || [] };
    await this._log(a.id, "owner", t);
    await this._log(a.id, "agent", r.text);
    a.lastSeenAt = this.now();
    await this._save(a);
    return { ok: true, reply: r.text, used: r.used || [] };
  }

  // 도구 하나 실행. 모델이 부른 순간의 권한을 저장소에서 다시 읽어 확인한다(대화 중 끈 권한도 바로 반영).
  async _runTool(agentId, tool, args) {
    const fresh = await this.get(agentId);
    const gate = checkScope(fresh, tool.scope, this.scopeOpts);
    const who = { id: agentId, name: fresh?.name || "?" };
    if (!gate.ok) {
      await this.host.audit?.(who, tool, false, gate.error);
      return { error: gate.error };
    }
    try {
      const out = await this.host[tool.host](who, args);
      await this.host.audit?.(who, tool, true, "");
      return out;
    } catch (e) {
      const msg = String(e?.message || "실행하지 못했어요").slice(0, 200);
      await this.host.audit?.(who, tool, false, msg);
      return { error: msg };
    }
  }

  // ---------- 에이전트 쪽(입장 코드로 들어옴) ----------
  async identify(code) {
    const id = await agentIdForCode(this.store, code, this.pepper);
    if (!id) return null;
    const a = await this.get(id);
    if (!a || a.status === "revoked") return null;
    a.lastSeenAt = this.now();
    await this._save(a);
    return a;
  }

  // 에이전트가 어떤 권한을 쓰려 할 때 서버가 하는 검사.
  gate(agent, scope) { return checkScope(agent, scope); }

  async agentReply(agent, text) {
    const g = checkScope(agent, "chat.reply");
    if (!g.ok) return fail(g.status, g.error);
    const t = String(text ?? "").trim();
    if (!t || t.length > MAX_TEXT) return fail(400, "메시지를 1~2000자로 적어 주세요");
    await this._log(agent.id, "agent", t);
    return { ok: true };
  }
}
