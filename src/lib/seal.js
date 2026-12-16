// 서버에 두는 작은 비밀값(웹훅 비밀 등)을 ATRIUM_KEY_SECRET 으로 잠근다. 저장 모양: "enc1:<iv>.<ct>" (AES-GCM, AAD 로 어느 칸인지 묶음)
// 교체 중(ATRIUM_KEY_SECRET_NEXT 있음)이면 새로 잠글 땐 NEXT, 풀 땐 지금 → NEXT 순. 옛 평문(접두어 없음)은 legacy 로 알려 주고 그대로 쓴다(다음에 잠금).
import { encryptSecret, decryptSecret } from "../phase1/crypto.js";

const PREFIX = "enc1:";
const ok = (s) => s && String(s).length >= 16;
export const canSeal = (env) => ok(env.ATRIUM_KEY_SECRET_NEXT) || ok(env.ATRIUM_KEY_SECRET);
export const isSealed = (v) => typeof v === "string" && v.startsWith(PREFIX);

export async function seal(env, aad, plain) {
  const m = ok(env.ATRIUM_KEY_SECRET_NEXT) ? env.ATRIUM_KEY_SECRET_NEXT : env.ATRIUM_KEY_SECRET;
  if (!ok(m)) throw Object.assign(new Error("서버에 ATRIUM_KEY_SECRET 이 없어 비밀값을 저장할 수 없어요"), { status: 503 });
  const box = await encryptSecret(String(plain), m, aad);
  return `${PREFIX}${box.iv}.${box.ct}`;
}
/** → { plain, stale } (stale: 옛 평문이거나 새 키로 다시 잠가야 함) · 못 풀면 null */
export async function unseal(env, aad, stored) {
  if (stored == null || stored === "") return { plain: "", stale: false };
  if (!isSealed(stored)) return { plain: String(stored), stale: true };
  const [iv, ct] = stored.slice(PREFIX.length).split(".");
  const write = ok(env.ATRIUM_KEY_SECRET_NEXT) ? env.ATRIUM_KEY_SECRET_NEXT : env.ATRIUM_KEY_SECRET;
  for (const m of [env.ATRIUM_KEY_SECRET, env.ATRIUM_KEY_SECRET_NEXT].filter(ok)) {
    try { return { plain: await decryptSecret({ iv, ct }, m, aad), stale: m !== write }; } catch {}
  }
  return null;
}
