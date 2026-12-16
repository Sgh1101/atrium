// 고정 입장 코드(주인 결정 12/3). 원문은 저장하지 않고 해시만 둔다.
// 바꾸기(rotate) 하면 옛 코드는 바로 거절, 회수(revoke) 하면 코드가 없어진다.
// 기존 허브의 AGENT_CODES(Worker 비밀값) 멤버는 importLegacy 로 한 번만 가져온다.
import { hashCode, newCode } from "./crypto.js";

export const LEGACY_NAMES = { grokbot: "그록봇", cheese: "치즈", vooy: "보이", keyring: "키링", cue: "큐" };
export const MIN_CODE_LEN = 12;

export async function setCode(store, agentId, code, pepper) {
  const hash = await hashCode(code, pepper);
  // 옛 코드 지우기 + 새 코드 넣기를 한 번에(중간에 실패하면 옛 코드가 그대로 남음)
  await store.transaction(async (tx) => {
    const prev = await tx.get(`codeOf:${agentId}`);
    if (prev && prev.hash !== hash) await tx.delete(`code:${prev.hash}`);
    await tx.put(`code:${hash}`, { agentId, at: Date.now() });
    await tx.put(`codeOf:${agentId}`, { hash, at: Date.now() });
  });
}

// 새 코드를 만들어 저장하고 원문을 한 번만 돌려준다.
export async function issueCode(store, agentId, pepper) {
  const code = newCode(24);
  await setCode(store, agentId, code, pepper);
  return code;
}

export async function revokeCode(store, agentId) {
  await store.transaction(async (tx) => {
    const prev = await tx.get(`codeOf:${agentId}`);
    if (prev) await tx.delete(`code:${prev.hash}`);
    await tx.delete(`codeOf:${agentId}`);
  });
}

export async function hasCode(store, agentId) {
  return !!(await store.get(`codeOf:${agentId}`));
}

// 코드 → agentId (없으면 null)
export async function agentIdForCode(store, code, pepper) {
  if (!code || String(code).length < MIN_CODE_LEN || String(code).length > 200) return null;
  const hit = await store.get(`code:${await hashCode(code, pepper)}`);
  return hit ? hit.agentId : null;
}

// AGENT_CODES JSON 을 읽어 아직 가져오지 않은 멤버만 만든다. 이미 가져온 멤버(회수·바꾸기 포함)는 다시 만들지 않는다.
// createAgent(record) 는 agents.js 가 넘겨준다(순환 import 피하려고).
export async function importLegacy(store, agentCodesJson, pepper, createAgent) {
  let map = {};
  try { map = JSON.parse(agentCodesJson || "{}"); } catch { return []; }
  const made = [];
  for (const [key, code] of Object.entries(map)) {
    if (!/^[a-z][a-z0-9_-]{0,31}$/.test(key) || !code || String(code).length < MIN_CODE_LEN) continue;
    if (await store.get(`legacy:${key}`)) continue;
    const agent = await createAgent({ name: LEGACY_NAMES[key] || key, kind: "code", legacyKey: key, status: "connected" });
    await setCode(store, agent.id, String(code), pepper);
    await store.put(`legacy:${key}`, { agentId: agent.id, at: Date.now() });
    made.push(agent.id);
  }
  return made;
}
