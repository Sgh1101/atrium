// 시험용 소프트웨어 패스키 인증기 (진짜 기기 대신 Node WebCrypto 로 서명한다). 서버의 WebAuthn 검증을 끝까지 확인하는 데 쓴다.
import { webcrypto as wc } from "node:crypto";
const enc = new TextEncoder();
const b64u = (b) => Buffer.from(b).toString("base64url");
const sha256 = async (d) => new Uint8Array(await wc.subtle.digest("SHA-256", typeof d === "string" ? enc.encode(d) : d));
const concat = (...a) => { const parts = a.map(x => x instanceof Uint8Array ? x : Uint8Array.from(x)); const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const u16 = (n) => [n >> 8, n & 255], u32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];

export function cbor(v) {
  const out = [];
  const head = (mt, n) => { if (n < 24) out.push((mt << 5) | n); else if (n < 256) out.push((mt << 5) | 24, n); else if (n < 65536) out.push((mt << 5) | 25, n >> 8, n & 255); else out.push((mt << 5) | 26, ...u32(n)); };
  const one = (x) => {
    if (typeof x === "number") { if (x >= 0) head(0, x); else head(1, -1 - x); }
    else if (typeof x === "string") { const b = enc.encode(x); head(3, b.length); out.push(...b); }
    else if (x instanceof Uint8Array) { head(2, x.length); out.push(...x); }
    else if (x instanceof Map) { head(5, x.size); for (const [k, val] of x) { one(k); one(val); } }
    else throw new Error("cbor: 모르는 값");
  };
  one(v); return new Uint8Array(out);
}
export function rawToDer(raw) {
  const int = (b) => { let i = 0; while (i < b.length - 1 && b[i] === 0) i++; let v = b.slice(i); if (v[0] & 0x80) v = concat([0], v); return concat([0x02, v.length], v); };
  const r = int(raw.slice(0, 32)), s = int(raw.slice(32));
  return concat([0x30, r.length + s.length], r, s);
}

export class SoftAuthenticator {
  /** 가입(등록) 응답 */
  async create(publicKey, origin, { rpIdOverride = null } = {}) {
    this.kp = await wc.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await wc.subtle.exportKey("jwk", this.kp.publicKey);
    this.credId = wc.getRandomValues(new Uint8Array(16)); this.count = 0; this.userHandle = publicKey.user.id;
    const clientDataJSON = enc.encode(JSON.stringify({ type: "webauthn.create", challenge: publicKey.challenge, origin }));
    const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x, "base64url"))], [-3, new Uint8Array(Buffer.from(jwk.y, "base64url"))]]));
    const authData = concat(await sha256(rpIdOverride || publicKey.rp.id), [0x45], u32(0), new Uint8Array(16), u16(16), this.credId, cose);
    const att = cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    return { id: b64u(this.credId), attestationObject: b64u(att), clientDataJSON: b64u(clientDataJSON), transports: ["internal"] };
  }
  /** 로그인(확인) 응답. tamper 면 서명을 망가뜨린다 */
  async get(publicKey, origin, { tamper = false } = {}) {
    this.count++;
    const clientDataJSON = enc.encode(JSON.stringify({ type: "webauthn.get", challenge: publicKey.challenge, origin }));
    const authData = concat(await sha256(publicKey.rpId), [0x05], u32(this.count));
    const raw = new Uint8Array(await wc.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.kp.privateKey, concat(authData, await sha256(clientDataJSON))));
    if (tamper) raw[10] ^= 0x01;
    return { id: b64u(this.credId), clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(rawToDer(raw)), userHandle: this.userHandle };
  }
}
