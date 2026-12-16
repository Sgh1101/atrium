// 1단계 로컬 HTTP 서버 본체(개발 서버와 UI 테스트가 같이 씀). 배포용 아님.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { handleAtrium } from "../index.js";
import { safeEqual } from "../crypto.js";

const root = fileURLToPath(new URL("../ui/", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

export function startPhase1Server({ service, ownerCode, port = 0 }) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/atrium/")) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const hasBody = !["GET", "HEAD"].includes(req.method) && chunks.length;
        const request = new Request(new URL(req.url, "http://localhost"), { method: req.method, headers: req.headers, body: hasBody ? Buffer.concat(chunks) : undefined });
        const isOwner = safeEqual(req.headers["x-owner-code"] || "", ownerCode);
        const r = await handleAtrium(request, { service, isOwner });
        res.writeHead(r.status, Object.fromEntries(r.headers));
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      const rel = normalize(url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, ""));
      if (rel.startsWith("..") || rel.includes("\0")) { res.writeHead(404).end(); return; }
      const data = await readFile(join(root, rel));
      res.writeHead(200, {
        "content-type": TYPES[extname(rel)] || "application/octet-stream",
        "cache-control": "no-store",
        "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
      });
      res.end(data);
    } catch {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("없음");
    }
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}
