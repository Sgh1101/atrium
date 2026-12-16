// 1단계 공용 암호 도구. Web Crypto 만 쓴다(Cloudflare Worker, Node 18+ 둘 다 동작).
const te = new TextEncoder();
const td = new TextDecoder();

export function safeEqual(a, b) {
  const x = te.encode(String(a)), y = te.encode(String(b));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] || 0) ^ (y[i] || 0);
  return d === 0;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function sha256hex(s) {
  return hex(await crypto.subtle.digest("SHA-256", te.encode(String(s))));
}

// 입장 코드 해시. pepper(서버 비밀값)가 있으면 HMAC, 없으면 SHA-256.
// 기존 허브의 기기 코드는 SHA-256 이라 pepper 없이도 같은 값이 나오게 둔다.
export async function hashCode(code, pepper) {
  if (!pepper) return sha256hex(code);
  const key = await crypto.subtle.importKey("raw", te.encode(String(pepper)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, te.encode(String(code))));
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
export function newCode(len = 24) {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  // 56자 알파벳: 256 % 56 편향을 없애려고 거부 샘플링
  let out = "";
  for (const b of bytes) {
    if (b < 224) out += CODE_ALPHABET[b % 56];
  }
  while (out.length < len) {
    const one = new Uint8Array(1);
    crypto.getRandomValues(one);
    if (one[0] < 224) out += CODE_ALPHABET[one[0] % 56];
  }
  return out;
}

export function newId(prefix = "a") {
  return prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);
}

// API 키 암호화: 서버 비밀값(masterSecret)에서 AES-GCM 키를 만든다.
// 저장되는 것은 { ct, iv } 뿐. 원문은 메모리에서만 잠깐 쓴다.
async function aesKey(masterSecret) {
  if (!masterSecret || String(masterSecret).length < 16) throw new Error("ATRIUM_KEY_SECRET 이 없거나 너무 짧아요(16자 이상)");
  const ikm = await crypto.subtle.importKey("raw", te.encode(String(masterSecret)), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: te.encode("atrium-phase1"), info: te.encode("agent-api-key") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function encryptSecret(plain, masterSecret, aad = "") {
  const key = await aesKey(masterSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(aad) }, key, te.encode(String(plain))));
  return { ct: b64(ct), iv: b64(iv) };
}

export async function decryptSecret(box, masterSecret, aad = "") {
  const key = await aesKey(masterSecret);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(box.iv), additionalData: te.encode(aad) }, key, unb64(box.ct));
  return td.decode(pt);
}

export function last4(s) {
  const t = String(s || "");
  return t.length >= 8 ? t.slice(-4) : "";
}
