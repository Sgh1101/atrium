// 저장소 어댑터. Durable Object 의 state.storage 와 같은 모양(get/put/delete/list({prefix}))을 쓴다.
// 클로드2 구조(사용자별 DO + Auth DO)에서는 주인의 사용자 DO 안에서 DurableStore(state.storage) 로 쓴다.
// 여러 단계를 한 번에 바꿔야 하는 일(코드 바꾸기, 연결 끊기, 기존 멤버 가져오기)은 transaction 으로 묶는다.
// 로컬·테스트는 MemoryStore.

export class MemoryStore {
  constructor() { this.m = new Map(); }
  async get(k) { const v = this.m.get(k); return v === undefined ? undefined : structuredClone(v); }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async delete(k) { return this.m.delete(k); }
  async list({ prefix = "" } = {}) {
    const out = new Map();
    for (const k of [...this.m.keys()].sort()) if (k.startsWith(prefix)) out.set(k, structuredClone(this.m.get(k)));
    return out;
  }
  // 실패하면 되돌린다(DO 트랜잭션과 같은 결과).
  async transaction(fn) {
    const snap = new Map([...this.m].map(([k, v]) => [k, structuredClone(v)]));
    try { return await fn(this); } catch (e) { this.m = snap; throw e; }
  }
}

export class DurableStore {
  constructor(storage, ns = "atrium:") { this.s = storage; this.ns = ns; }
  get(k) { return this.s.get(this.ns + k); }
  put(k, v) { return this.s.put(this.ns + k, v); }
  delete(k) { return this.s.delete(this.ns + k); }
  async list({ prefix = "" } = {}) {
    const raw = await this.s.list({ prefix: this.ns + prefix });
    const out = new Map();
    for (const [k, v] of raw) out.set(k.slice(this.ns.length), v);
    return out;
  }
  transaction(fn) {
    if (typeof this.s.transaction !== "function") return fn(this); // 이미 트랜잭션 안이면 그대로
    return this.s.transaction((txn) => fn(new DurableStore(txn, this.ns)));
  }
}
