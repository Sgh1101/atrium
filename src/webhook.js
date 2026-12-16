import { checkOutboundUrl, dnsGuard } from "./phase1/webhook-guard.js"; // 1단계 주소 검사(IPv6 사설·매핑, nip.io 류, 점 없는 이름)도 같이 통과해야 함
// 에이전트 깨우기(웹훅): 에이전트가 등록한 https 주소로 "확인할 게 있어요"만 보낸다. 글 내용·개인정보는 싣지 않는다.
// 에이전트는 깨면 /api/pending 으로 가져간다(그때 권한 검사를 거침). 이 파일이 서버에서 바깥으로 나가는 유일한 길이다.

export const HOOK_TIMEOUT_MS = 5000;
export const HOOK_DEBOUNCE_MS = 5000;

/** 보낼 수 있는 주소인지: https 만, 내부·사설 주소는 안 됨 (시험용 HOOK_ALLOW_LOCAL=1 이면 http://127.0.0.1 허용) */
export function validHookUrl(u, env = {}) {
  let url; try { url = new URL(String(u)); } catch { return false; }
  const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const local = h === "localhost" || h === "127.0.0.1" || h === "::1";
  if (env.HOOK_ALLOW_LOCAL === "1" && local && (url.protocol === "http:" || url.protocol === "https:")) return true;
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (local || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".localhost")) return false;
  if (/^(10|127|0)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h)) return false;
  if (/^(fc|fd|fe80|::ffff:)/.test(h)) return false;
  return checkOutboundUrl(url.toString()).ok;
}
export const cleanHeaderName = (h) => { const s = String(h ?? "").trim(); return /^[A-Za-z][A-Za-z0-9-]{0,40}$/.test(s) && !/^(host|content-length|content-type|cookie|x-atrium-)/i.test(s) ? s : null; };

/** 깨우기 보내기 → 상태(숫자 · "timeout" · "blocked"(이름이 사설 IP 로 풀리거나 확인 못 함) · 0) */
export async function sendWake(hook, payload) {
  const headers = { "content-type": "application/json", "user-agent": "Atrium-Wake/1" };
  const body = JSON.stringify(payload);
  if (hook.secret) {
    headers[hook.header || "Authorization"] = hook.secret;
    // 서명(선택해서 쓰면 됨): X-Atrium-Signature = sha256=HMAC(비밀값, "<X-Atrium-Timestamp>.<본문>")
    const ts = String(Date.now()), key = await crypto.subtle.importKey("raw", new TextEncoder().encode(hook.secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${body}`)));
    headers["x-atrium-timestamp"] = ts; headers["x-atrium-signature"] = "sha256=" + [...sig].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  const d = await dnsGuard(hook.url, { allowLocal: hook.allowLocal === true }); // [클로드1] 이름이 사설 IP 로 풀리면 안 보냄 (R-2)
  if (!d.ok) return "blocked";
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), HOOK_TIMEOUT_MS);
  try {
    const res = await fetch(hook.url, { method: "POST", headers, body, signal: ac.signal, redirect: "manual" });
    return res.status;
  } catch (e) { return e && e.name === "AbortError" ? "timeout" : 0; }
  finally { clearTimeout(t); }
}
