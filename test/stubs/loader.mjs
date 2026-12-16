// [클로드1] "cloudflare:workers" 를 test/stubs/cloudflare-workers.mjs 로 바꿔 부르는 node 로더
export async function resolve(spec, ctx, next) {
  if (spec === "cloudflare:workers") return { url: new URL("./cloudflare-workers.mjs", import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
