// [클로드1] 시험용 가짜 "cloudflare:workers" — Durable Object 클래스의 메서드 하나만 node 에서 불러 시험할 때 씀
export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }
export class WorkerEntrypoint {}
export const env = {};
