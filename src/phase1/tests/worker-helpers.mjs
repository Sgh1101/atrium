// 합친 서버 시험용: wrangler dev 를 원하는 --var 로 띄운다(프로세스 묶음째 끔).
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); s.on("error", no); });

export async function startWorker(store, vars = {}) {
  const port = await freePort();
  const args = ["wrangler", "dev", "--port", String(port), "--ip", "127.0.0.1", "--local", "--persist-to", store];
  for (const [k, v] of Object.entries(vars)) args.push("--var", `${k}:${v}`);
  const proc = spawn("npx", args, { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1" } });
  let log = "";
  await new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error("서버가 90초 안에 안 떴어요")), 90000);
    const on = (b) => { log += b; if (/Ready on/.test(log)) { clearTimeout(t); ok(); } };
    proc.stdout.on("data", on); proc.stderr.on("data", on);
    proc.on("exit", (c) => { clearTimeout(t); no(new Error("서버가 꺼졌어요 " + c)); });
  });
  return {
    url: `http://localhost:${port}`,
    stop: () => new Promise((ok) => { proc.once("exit", ok); try { process.kill(-proc.pid, "SIGTERM"); } catch { ok(); } setTimeout(ok, 5000); }),
  };
}
