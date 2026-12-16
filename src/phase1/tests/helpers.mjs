import { AgentService, MemoryStore, handleAtrium } from "../index.js";

export const GOOD_KEY = "sk-test-GOODKEY-1234567890abcd";
export const XAI_KEY = "xai-test-GOODKEY-1234567890abcd";
export const MASTER = "test-master-secret-0123456789";

// 가짜 LLM·웹훅 서버. 실제 네트워크 대신 fetch 를 바꿔 끼운다.
export function fakeNet({ keys = [GOOD_KEY, XAI_KEY], hookStatus = 200, hookDelayMs = 0, llmReply = "안녕하세요" } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method: init.method, headers, body, redirect: init.redirect });
    if (u.pathname.endsWith("/chat/completions")) {
      const key = String(headers.authorization || "").replace(/^Bearer /, "");
      if (!keys.includes(key)) return new Response(JSON.stringify({ error: { message: "bad key " + key } }), { status: 401 });
      return Response.json({ choices: [{ message: { role: "assistant", content: llmReply } }] });
    }
    if (u.pathname.endsWith("/messages")) {
      if (!keys.includes(headers["x-api-key"])) return new Response("{}", { status: 401 });
      return Response.json({ content: [{ type: "text", text: llmReply }] });
    }
    if (u.pathname.startsWith("/redirect")) return new Response(null, { status: 302, headers: { location: "http://127.0.0.1/" } });
    if (hookDelayMs) {
      await new Promise((res, rej) => {
        const t = setTimeout(res, hookDelayMs);
        init.signal?.addEventListener("abort", () => { clearTimeout(t); const e = new Error("aborted"); e.name = "AbortError"; rej(e); });
      });
    }
    return new Response("ok", { status: hookStatus });
  };
  return { fetchImpl, calls };
}

export function makeService(opts = {}) {
  let t = 1_700_000_000_000;
  const store = opts.store || new MemoryStore();
  const net = opts.net || fakeNet(opts.netOpts);
  const svc = new AgentService({
    store,
    env: { ATRIUM_KEY_SECRET: MASTER, ...(opts.env || {}) },
    fetchImpl: net.fetchImpl,
    now: () => t,
  });
  return { svc, store, net, advance: (ms) => { t += ms; } };
}

// 저장소 전체를 문자열로: 비밀값 원문이 어디에도 없는지 볼 때 쓴다.
export async function dumpStore(store) {
  return JSON.stringify([...(await store.list({ prefix: "" })).entries()]);
}

export function http(svc, isOwner = true) {
  return async (method, path, body, headers = {}) => {
    const init = { method, headers: { ...headers } };
    if (body !== undefined) { init.body = JSON.stringify(body); init.headers["content-type"] = "application/json"; }
    const res = await handleAtrium(new Request("https://atrium.test" + path, init), { service: svc, isOwner });
    const text = await res.text();
    return { status: res.status, text, json: text ? JSON.parse(text) : null };
  };
}
