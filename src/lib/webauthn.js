// 패스키(WebAuthn) 검증 — 라이브러리 없이 WebCrypto 로.
// 가입: attestation "none" 을 요청하고 공개키만 저장(기기 정보는 안 받음). 로그인: 서명·챌린지·출처·rpId 해시를 확인.
import { b64u, unb64u } from "./crypto.js";

// ---------- CBOR (필요한 만큼만) ----------
export function cborDecode(bytes) {
  let i = 0;
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const len = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return u8[i++];
    if (ai === 25) { const v = (u8[i] << 8) | u8[i + 1]; i += 2; return v; }
    if (ai === 26) { const v = ((u8[i] << 24) >>> 0) + (u8[i + 1] << 16) + (u8[i + 2] << 8) + u8[i + 3]; i += 4; return v; }
    if (ai === 27) { let v = 0; for (let k = 0; k < 8; k++) v = v * 256 + u8[i + k]; i += 8; return v; }
    throw new Error("CBOR: 지원하지 않는 길이");
  };
  const item = () => {
    if (i >= u8.length) throw new Error("CBOR: 끝");
    const b = u8[i++], mt = b >> 5, ai = b & 31;
    switch (mt) {
      case 0: return len(ai);
      case 1: return -1 - len(ai);
      case 2: { const n = len(ai); const v = u8.slice(i, i + n); i += n; return v; }
      case 3: { const n = len(ai); const v = new TextDecoder().decode(u8.slice(i, i + n)); i += n; return v; }
      case 4: { const n = len(ai), a = []; for (let k = 0; k < n; k++) a.push(item()); return a; }
      case 5: { const n = len(ai), m = new Map(); for (let k = 0; k < n; k++) { const key = item(); m.set(key, item()); } return m; }
      case 7: if (ai === 20) return false; if (ai === 21) return true; if (ai === 22) return null; throw new Error("CBOR: 지원하지 않는 값");
      default: throw new Error("CBOR: 지원하지 않는 형식");
    }
  };
  const v = item();
  return { value: v, end: i };
}

// ---------- 인증기 데이터 ----------
export function parseAuthData(ad) {
  const u8 = ad instanceof Uint8Array ? ad : new Uint8Array(ad);
  if (u8.length < 37) throw new Error("인증 데이터가 짧아요");
  const flags = u8[32];
  const out = { rpIdHash: u8.slice(0, 32), flags, up: !!(flags & 1), uv: !!(flags & 4), at: !!(flags & 64), signCount: ((u8[33] << 24) >>> 0) + (u8[34] << 16) + (u8[35] << 8) + u8[36] };
  if (out.at) {
    const credLen = (u8[53] << 8) | u8[54];
    out.credentialId = u8.slice(55, 55 + credLen);
    const { value } = cborDecode(u8.slice(55 + credLen));
    out.cose = value;
  }
  return out;
}

/** COSE 공개키 → JWK (ES256 / RS256 만) */
export function coseToJwk(cose) {
  const kty = cose.get(1), alg = cose.get(3);
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) return { alg: -7, jwk: { kty: "EC", crv: "P-256", x: b64u(cose.get(-2)), y: b64u(cose.get(-3)), ext: true } };
  if (kty === 3 && alg === -257) return { alg: -257, jwk: { kty: "RSA", n: b64u(cose.get(-1)), e: b64u(cose.get(-2)), alg: "RS256", ext: true } };
  throw new Error("지원하지 않는 패스키 종류예요(ES256·RS256 만)");
}

const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? new TextEncoder().encode(data) : data));
const eqBytes = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);

function checkClientData(clientDataB64, type, challenge, origin) {
  let cd;
  try { cd = JSON.parse(new TextDecoder().decode(unb64u(clientDataB64))); } catch { throw new Error("clientDataJSON 을 읽지 못했어요"); }
  if (cd.type !== type) throw new Error("요청 종류가 달라요");
  if (cd.challenge !== challenge) throw new Error("챌린지가 맞지 않아요");
  if (cd.origin !== origin) throw new Error("다른 주소에서 온 요청이에요");
  return cd;
}

/** 가입(등록) 검증 → {credentialId, alg, jwk, signCount} */
export async function verifyRegistration({ attestationObject, clientDataJSON }, { challenge, origin, rpId }) {
  checkClientData(clientDataJSON, "webauthn.create", challenge, origin);
  const { value: att } = cborDecode(unb64u(attestationObject));
  const ad = parseAuthData(att.get("authData"));
  if (!eqBytes(ad.rpIdHash, await sha256(rpId))) throw new Error("다른 사이트의 패스키예요");
  if (!ad.up) throw new Error("사용자 확인이 없어요");
  if (!ad.at || !ad.credentialId) throw new Error("공개키가 없어요");
  const { alg, jwk } = coseToJwk(ad.cose);
  return { credentialId: b64u(ad.credentialId), alg, jwk, signCount: ad.signCount, uv: ad.uv };
}

/** DER ECDSA 서명 → WebCrypto 의 r||s (64바이트) */
export function derToRaw(der) {
  const u8 = der instanceof Uint8Array ? der : new Uint8Array(der);
  if (u8[0] !== 0x30) throw new Error("서명 형식이 달라요");
  let i = 2; if (u8[1] & 0x80) i = 2 + (u8[1] & 0x7f);
  const read = () => { if (u8[i++] !== 0x02) throw new Error("서명 형식이 달라요"); const n = u8[i++]; let v = u8.slice(i, i + n); i += n; while (v.length > 32 && v[0] === 0) v = v.slice(1); const out = new Uint8Array(32); out.set(v, 32 - v.length); return out; };
  const r = read(), s = read(), raw = new Uint8Array(64); raw.set(r, 0); raw.set(s, 32); return raw;
}

/** 로그인(확인) 검증 → {signCount, uv} */
export async function verifyAssertion({ clientDataJSON, authenticatorData, signature }, cred, { challenge, origin, rpId }) {
  checkClientData(clientDataJSON, "webauthn.get", challenge, origin);
  const adBytes = unb64u(authenticatorData), ad = parseAuthData(adBytes);
  if (!eqBytes(ad.rpIdHash, await sha256(rpId))) throw new Error("다른 사이트의 패스키예요");
  if (!ad.up) throw new Error("사용자 확인이 없어요");
  const signed = new Uint8Array(adBytes.length + 32);
  signed.set(adBytes, 0); signed.set(await sha256(unb64u(clientDataJSON)), adBytes.length);
  const jwk = JSON.parse(cred.jwk);
  let ok = false;
  if (cred.alg === -7) {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, derToRaw(unb64u(signature)), signed);
  } else if (cred.alg === -257) {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, unb64u(signature), signed);
  }
  if (!ok) throw new Error("패스키 서명이 맞지 않아요");
  // 서명 횟수: 둘 다 0 이 아닌데 줄었으면 복제된 인증기일 수 있음
  if (ad.signCount !== 0 && cred.sign_count !== 0 && ad.signCount <= cred.sign_count) throw new Error("패스키 사용 횟수가 이상해요(복제 의심)");
  return { signCount: ad.signCount, uv: ad.uv };
}
