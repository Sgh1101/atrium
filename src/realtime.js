// #26 실시간: WebSocket(Durable Object Hibernation API). 내용은 싣지 않고 "바뀌었어요/할 일이 생겼어요"만 보낸다
// (웹훅과 같은 원칙 → 받은 쪽이 HTTP 로 가져감). 롱폴링(/api/agent/wait)·폴링은 대체 길로 그대로 둔다.
//   주인 화면: GET /api/ws (세션 쿠키) → {"type":"changed","what":"message|room|dm|approval|debate|…"}
//   에이전트:  GET /api/agent/ws (X-Entry-Code / Authorization: Bearer) → {"type":"wake","reason":"…","next":"GET /api/pending"}
const MAX_SOCKETS = 20;
export function acceptSocket(app, req, tag) {
  if ((req.headers.get("upgrade") || "").toLowerCase() !== "websocket") return new Response(JSON.stringify({ error: "WebSocket 연결(Upgrade: websocket)로 열어 주세요" }), { status: 426, headers: { "content-type": "application/json; charset=utf-8" } });
  const all = app.ctx.getWebSockets();
  if (all.length >= MAX_SOCKETS) { try { all[0].close(1013, "too many sockets"); } catch {} }
  const pair = new WebSocketPair();
  app.ctx.acceptWebSocket(pair[1], [tag]);
  pair[1].send(JSON.stringify({ type: "hello", at: Date.now(), note: tag === "owner" ? "바뀌면 changed 를 보내요" : "할 일이 생기면 wake 를 보내요. 내용은 GET /api/pending 으로 가져가세요" }));
  return new Response(null, { status: 101, webSocket: pair[0] });
}
function send(app, tag, obj) {
  let n = 0;
  for (const ws of app.ctx.getWebSockets?.(tag) || []) { try { ws.send(JSON.stringify(obj)); n++; } catch {} }
  return n;
}
const pending = new WeakMap();
/** 주인 화면에 '바뀜' 알림(0.3초 안 여러 번은 한 번으로) */
export function notifyOwner(app, what) {
  if (!app.ctx?.getWebSockets) return;
  let p = pending.get(app);
  if (p) { p.add(what); return; }
  pending.set(app, p = new Set([what]));
  setTimeout(() => { const s = pending.get(app); pending.delete(app); if (s) send(app, "owner", { type: "changed", what: [...s], at: Date.now() }); }, 300);
}
export const notifyAgent = (app, id, reason) => app.ctx?.getWebSockets ? send(app, `agent:${id}`, { type: "wake", reason, at: Date.now(), next: "GET /api/pending" }) : 0;
/** 받은 글: ping → pong 만. 글 보내기는 HTTP 로(같은 규칙) */
export function onSocketMessage(ws, msg) {
  let m = null; try { m = JSON.parse(typeof msg === "string" ? msg : new TextDecoder().decode(msg)); } catch {}
  if (m?.type === "ping") ws.send(JSON.stringify({ type: "pong", at: Date.now() }));
  else ws.send(JSON.stringify({ type: "error", error: "여기선 ping 만 받아요. 글은 HTTP(POST /api/messages)로 보내 주세요" }));
}
