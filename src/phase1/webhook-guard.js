// 바깥 주소 검사(웹훅·LLM 공용)와 웹훅 깨우기.
// 규칙: https 만, 아이디·비번 넣은 주소 금지, 사설·루프백·링크로컬·메타데이터 주소 금지,
// 리다이렉트 따라가지 않음, 시간 제한.
// [클로드1 12/6, 점검 #5 R-2] 이름이 사설 IP 로 풀리는 경우: Workers 에서는 보내기 직전에 DoH 로 이름을 풀어
//   A·AAAA 중 하나라도 사설·예약 주소면 막는다(resolvedPublic). 확인 못 하면 막는다(fail-closed).
//   [클로드1 점검 #52] 통과(공개) 결과는 캐시하지 않는다(매번 다시 확인 → rebinding 창을 60초에서 확인~fetch 사이로 줄임). 막힘만 10초 캐시, 캐시는 최대 256개.
// 한계: 확인한 뒤 fetch 가 이름을 다시 푸는 사이 DNS 가 바뀌는 경우(rebinding, 수 ms)는 못 막는다 — Workers fetch 는 IP 고정을 못 함.
//       (예전 주석의 "Worker fetch 는 사설망에 닿지 않음"은 문서로 확인하지 못해 2차 방어로 기대하지 않는다.)

const BLOCKED_HOSTS = new Set([
  "localhost", "metadata", "metadata.google.internal", "metadata.goog", "instance-data",
  "instance-data.ec2.internal", "kubernetes.default", "kubernetes.default.svc",
]);
const BLOCKED_SUFFIX = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".intranet", ".corp", ".svc", ".cluster.local"];

function ipv4Parts(h) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
}

function privateV4([a, b]) {
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // 링크로컬·메타데이터
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) || // 192.0.0.0/24, 192.0.2.0/24
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51) || (a === 203 && b === 0);
}

function privateV6(h) {
  const s = h.toLowerCase();
  if (s === "::" || s === "::1") return true;
  if (/^f[cd]/.test(s)) return true; // fc00::/7
  if (/^fe[89ab]/.test(s)) return true; // fe80::/10
  if (/^ff/.test(s)) return true; // 멀티캐스트
  if (s.startsWith("2001:db8")) return true;
  if (s.startsWith("64:ff9b")) return true; // NAT64
  const mapped = /^::ffff:(.+)$/.exec(s);
  if (mapped) {
    const v4 = ipv4Parts(mapped[1]);
    if (v4) return privateV4(v4);
    const hx = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped[1]);
    if (hx) {
      const n1 = parseInt(hx[1], 16), n2 = parseInt(hx[2], 16);
      return privateV4([n1 >> 8, n1 & 255, n2 >> 8, n2 & 255]);
    }
    return true;
  }
  return false;
}

// 결과: { ok: true, url } 또는 { ok: false, error }
// allowLocal: 시험 전용(클로드2 와 같은 HOOK_ALLOW_LOCAL=1). http(s)://127.0.0.1·localhost 만 더 허용한다. 배포 설정에는 넣지 않는다.
export function checkOutboundUrl(raw, { allowLocal = false } = {}) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { return { ok: false, error: "주소 형식이 틀렸어요" }; }
  if (allowLocal && (u.hostname === "127.0.0.1" || u.hostname === "localhost") && (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password) return { ok: true, url: u.toString() };
  if (u.protocol !== "https:") return { ok: false, error: "https 주소만 돼요" };
  if (u.username || u.password) return { ok: false, error: "주소에 아이디·비밀번호를 넣을 수 없어요" };
  if (String(raw).length > 2000) return { ok: false, error: "주소가 너무 길어요" };
  let host = u.hostname.toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host) return { ok: false, error: "주소 형식이 틀렸어요" };
  if (host.startsWith("[")) {
    if (privateV6(host.slice(1, -1))) return { ok: false, error: "내부망 주소는 쓸 수 없어요" };
    return { ok: true, url: u.toString() };
  }
  const v4 = ipv4Parts(host);
  if (v4) {
    if (privateV4(v4)) return { ok: false, error: "내부망 주소는 쓸 수 없어요" };
    return { ok: true, url: u.toString() };
  }
  if (!host.includes(".")) return { ok: false, error: "내부망 주소는 쓸 수 없어요" };
  if (BLOCKED_HOSTS.has(host) || BLOCKED_SUFFIX.some((s) => host.endsWith(s))) return { ok: false, error: "내부망 주소는 쓸 수 없어요" };
  // nip.io 같은 "IP 를 이름에 넣는" 서비스로 사설 IP 를 우회하는 것 차단
  const embedded = /(?:^|[.-])(\d{1,3})[.-](\d{1,3})[.-](\d{1,3})[.-](\d{1,3})(?:[.-]|$)/.exec(host);
  if (embedded) {
    const p = embedded.slice(1).map(Number);
    if (p.every((n) => n <= 255) && privateV4(p)) return { ok: false, error: "내부망 주소는 쓸 수 없어요" };
  }
  return { ok: true, url: u.toString() };
}

// ---------- 이름 풀어 보기 (DoH) ----------
const DOH_URL = "https://cloudflare-dns.com/dns-query";
const DNS_BAD_TTL_MS = 10_000, DNS_CACHE_MAX = 256; /* [클로드1] 점검 #52: 공개 결과는 캐시 안 함, 크기 제한 */
const dnsCache = new Map(); // host → { r, until } — 막힌 결과만
export const dnsCacheSize = () => dnsCache.size; // 시험용
const IN_WORKERS = typeof WebSocketPair !== "undefined"; // Workers(wrangler dev 포함)에서만 기본으로 켬. node 단위 시험은 끔
/** DoH JSON 답에 사설·예약 주소가 있는지 (A=1, AAAA=28) */
export function privateAnswer(j) {
  return (j?.Answer || []).some((a) => (a.type === 1 && (!ipv4Parts(String(a.data)) || privateV4(ipv4Parts(String(a.data))))) || (a.type === 28 && privateV6(String(a.data))));
}
const addrCount = (j) => (j?.Answer || []).filter((a) => a.type === 1 || a.type === 28).length;
/** 이름이 공개 주소로만 풀리는지. IP 글자·localhost 는 checkOutboundUrl 이 이미 봤으므로 넘어감 */
export async function resolvedPublic(host, { fetchImpl = fetch, now = Date.now() } = {}) {
  let h = String(host || "").toLowerCase().replace(/^\[|\]$/g, ""); if (h.endsWith(".")) h = h.slice(0, -1);
  if (!h || h === "localhost" || ipv4Parts(h) || h.includes(":")) return { ok: true };
  const hit = dnsCache.get(h); if (hit && hit.until > now) return hit.r;
  let r = { ok: true }, n = 0;
  try {
    for (const type of ["A", "AAAA"]) {
      const res = await fetchImpl(`${DOH_URL}?name=${encodeURIComponent(h)}&type=${type}`, { headers: { accept: "application/dns-json" } });
      if (!res.ok) { r = { ok: false, error: "주소를 확인하지 못했어요" }; break; }
      const j = await res.json();
      if (privateAnswer(j)) { r = { ok: false, error: "내부망 주소로 풀리는 이름은 쓸 수 없어요" }; break; }
      n += addrCount(j);
    }
    if (r.ok && !n) r = { ok: false, error: "주소를 찾지 못했어요" };
  } catch { r = { ok: false, error: "주소를 확인하지 못했어요" }; }
  if (!r.ok) {
    if (dnsCache.size >= DNS_CACHE_MAX) { for (const [k, v] of dnsCache) if (v.until <= now) dnsCache.delete(k); if (dnsCache.size >= DNS_CACHE_MAX) dnsCache.clear(); }
    dnsCache.set(h, { r, until: now + DNS_BAD_TTL_MS });
  } else dnsCache.delete(h);
  return r;
}
/** 시험·운영 공용: 보내기 전에 부름. Workers 가 아니거나 시험용 로컬 주소면 건너뜀 */
export async function dnsGuard(url, { allowLocal = false, dns = IN_WORKERS, dnsFetch } = {}) {
  if (!dns) return { ok: true };
  let u; try { u = new URL(url); } catch { return { ok: false, error: "주소 형식이 틀렸어요" }; }
  if (allowLocal && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return { ok: true };
  return resolvedPublic(u.hostname, dnsFetch ? { fetchImpl: dnsFetch } : {});
}

const BAD_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "cookie", "content-type"]);
export function cleanHeaderName(s) {
  const h = String(s ?? "").trim() || "Authorization";
  if (!/^[A-Za-z][A-Za-z0-9-]{0,62}$/.test(h)) return null;
  if (BAD_HEADERS.has(h.toLowerCase())) return null;
  return h;
}

// fetch 를 시간 제한·리다이렉트 금지로 감싼다. 3xx 는 실패로 본다.
export async function guardedFetch(url, init = {}, { timeoutMs = 5000, fetchImpl = fetch, allowLocal = false, dns, dnsFetch } = {}) {
  const chk = checkOutboundUrl(url, { allowLocal });
  if (!chk.ok) return { ok: false, status: "blocked", error: chk.error };
  const d = await dnsGuard(chk.url, { allowLocal, dnsFetch, ...(dns === undefined ? {} : { dns }) });
  if (!d.ok) return { ok: false, status: "blocked", error: d.error };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(chk.url, { ...init, redirect: "manual", signal: ac.signal });
    if (res.status >= 300 && res.status < 400) return { ok: false, status: res.status, error: "리다이렉트는 따라가지 않아요", res };
    return { ok: res.ok, status: res.status, res };
  } catch (e) {
    return { ok: false, status: e && e.name === "AbortError" ? "timeout" : "error", error: e && e.name === "AbortError" ? "시간 초과" : "연결 실패" };
  } finally {
    clearTimeout(t);
  }
}

export const WAKE_MIN_INTERVAL_MS = 20_000;
export const WAKE_TEXT = "확인할 게 있어요";

// 깨우기 본문. 클로드2 webhook.js 와 같은 규칙: 메시지 내용은 넣지 않는다.
// 에이전트는 깨어난 뒤 자기 입장 코드로 API 를 불러 내용을 가져간다.
export function buildWakePayload({ event = "atrium_wake", agentId, messageId = null, hub = "" }) {
  return { event, hub, agentId, messageId, text: WAKE_TEXT, at: new Date().toISOString() };
}

// hook: { url, header, secret? } — secret 은 복호화된 값(있으면).
// 결과: { status: 200|...|"timeout"|"blocked"|"error"|"throttled" }
export async function sendWake(hook, payload, { lastWakeAt = 0, now = Date.now(), fetchImpl, timeoutMs = 5000 } = {}) {
  if (now - lastWakeAt < WAKE_MIN_INTERVAL_MS) return { status: "throttled", ok: false };
  const headers = { "content-type": "application/json" };
  if (hook.secret) headers[hook.header || "Authorization"] = hook.secret;
  const r = await guardedFetch(hook.url, { method: "POST", headers, body: JSON.stringify(payload) }, { timeoutMs, fetchImpl });
  return { status: r.status, ok: r.ok };
}
