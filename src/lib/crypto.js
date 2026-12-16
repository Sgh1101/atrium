// 보안 도우미: 해시 · 비교 · 토큰 · 비밀번호(주인 코드) 저장
const te = new TextEncoder();

export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64u = (str) => { let t = String(str).replace(/-/g, "+").replace(/_/g, "/"); t += "=".repeat((4 - t.length % 4) % 4); return Uint8Array.from(atob(t), c => c.charCodeAt(0)); };

/** 길이가 달라도 시간이 새지 않게 비교 */
export function safeEqual(a, b) {
  const x = te.encode(String(a)), y = te.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}
export async function sha256hex(s) {
  const buf = await crypto.subtle.digest("SHA-256", te.encode(String(s)));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
export const randomToken = (prefix = "", bytes = 32) => prefix + b64u(crypto.getRandomValues(new Uint8Array(bytes)));

// 주인 코드: PBKDF2-SHA256 (Workers 최대 100,000회) + 소금. 원문은 저장하지 않는다
const PBKDF2_ITER = 100000;
export async function hashSecret(secret, saltB64 = null) {
  const salt = saltB64 ? unb64u(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", te.encode(String(secret)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITER }, key, 256);
  return { salt: b64u(salt), hash: b64u(bits), iter: PBKDF2_ITER };
}
export async function verifySecret(secret, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const h = await hashSecret(secret, stored.salt);
  return safeEqual(h.hash, stored.hash);
}
