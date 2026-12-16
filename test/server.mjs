// 시험용 로컬 서버: 빈 저장소(또는 주어진 저장소)로 wrangler dev 를 띄우고, 끝나면 끈다.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

// wrangler dev 띄우고 끄기 (다른 시험 파일도 씀)
// 리눅스·맥: npx 로 띄우고 프로세스 묶음(detached)째 끈다. Windows: npx 가 .cmd 라 spawn 이 못 찾고(ENOENT) 음수 pid 도 안 돼서,
// node 로 wrangler 를 직접 띄우고 taskkill /T 로 자식(workerd)까지 끈다.
const WIN = process.platform === "win32";
const WRANGLER = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
export function spawnWrangler(args, env = {}) {
  const opts = { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, NO_COLOR: "1", ...env } };
  return WIN ? spawn(process.execPath, [WRANGLER, ...args], { ...opts, windowsHide: true }) : spawn("npx", ["wrangler", ...args], { ...opts, detached: true });
}
export function killTree(pid, signal = "SIGTERM") {
  if (WIN) { try { spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); } catch {} return; }
  try { process.kill(-pid, signal); } catch { try { process.kill(pid, signal); } catch {} }
}

// 시험이 도중에 죽어도(실패·예외) 띄운 서버 묶음이 남지 않게
const GROUPS = new Set();
process.on("exit", () => { for (const g of GROUPS) killTree(g, "SIGKILL"); });
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });

/** dir 을 주면 그 저장소를 쓰고, keep 이면 끝나도 지우지 않는다(재시작 시험용) */
export async function startServer({ dir = null, keep = false, vars = {} } = {}) {
  const port = await freePort();
  const store = dir || mkdtempSync(join(tmpdir(), "atrium-test-"));
  const proc = spawnWrangler(["dev", "--port", String(port), "--ip", "127.0.0.1", "--local", "--persist-to", store, "--var", "HOOK_ALLOW_LOCAL:1", ...Object.entries({ TRIAL_AGENTS: "0", ATRIUM_KEY_SECRET: "test-server-key-secret-0123456789", ...vars }).flatMap(([k, v]) => ["--var", `${k}:${v}`])]);
  GROUPS.add(proc.pid); proc.on("exit", () => GROUPS.delete(proc.pid)); // 묶음(프로세스 그룹)으로 띄워 끌 때 wrangler·workerd 까지 같이 끈다
  let log = "";
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("서버가 90초 안에 안 떴어요\n" + log)), 90000);
    const on = (b) => { log += b; if (/Ready on/.test(log)) { clearTimeout(t); resolve(); } };
    proc.stdout.on("data", on); proc.stderr.on("data", on);
    proc.on("exit", (c) => { clearTimeout(t); reject(new Error(`서버가 꺼졌어요(${c})\n${log}`)); });
  });
  const url = `http://localhost:${port}`;
  return {
    url, dir: store, log: () => log,
    stop: () => new Promise((res) => { proc.once("exit", () => { if (!keep) { try { rmSync(store, { recursive: true, force: true }); } catch {} } res(); }); killTree(proc.pid); setTimeout(res, 5000); }),
  };
}

/** 쿠키를 기억하는 작은 클라이언트 (사람 = 화면 흉내) */
export function client(base) {
  let cookie = "";
  async function call(path, { method = "GET", body, headers = {}, csrf = true } = {}) {
    const h = { ...(body ? { "content-type": "application/json" } : {}), ...(csrf ? { "x-requested-with": "atrium" } : {}), ...(cookie ? { cookie } : {}), ...headers };
    const r = await fetch(base + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
    const sc = r.headers.get("set-cookie");
    if (sc) { const m = /atrium_sid=([^;]*)/.exec(sc); cookie = m && m[1] !== "x" ? `atrium_sid=${m[1]}` : ""; }
    let data = {}; try { data = await r.json(); } catch {}
    return { status: r.status, data, headers: r.headers };
  }
  return { call, get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}

/** 에이전트 흉내: 코드로 부른다 (headers 방식 · ?k= 방식 둘 다) */
export function agentClient(base, code) {
  return async function call(path, { method = "GET", body, viaQuery = false } = {}) {
    const url = base + path + (viaQuery ? (path.includes("?") ? "&" : "?") + "k=" + encodeURIComponent(code) : "");
    const r = await fetch(url, { method, headers: { ...(viaQuery ? {} : { "x-entry-code": code }), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let data = {}; try { data = await r.json(); } catch {}
    return { status: r.status, data };
  };
}
