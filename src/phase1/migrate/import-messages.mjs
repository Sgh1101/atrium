// 꺼낸 기존 허브 파일(.hub-export.json)의 채널·단톡·개인톡 글을 아트리움에 "복사"한다(원본 허브는 건드리지 않음).
//   ATRIUM_URL=https://… ATRIUM_ADMIN_TOKEN_FILE=/경로/토큰파일 node import-messages.mjs <파일>.hub-export.json [--dry-run]
// - 운영자 관리 토큰(Worker 비밀값 ATRIUM_ADMIN_TOKEN)으로 /api/admin/legacy/messages 를 부른다. 토큰은 파일로만 받는다.
// - ATRIUM_LEGACY_USER 로 정한 사용자에게만 들어간다. 같은 글(id)은 다시 넣지 않으니 여러 번 돌려도 된다.
// - 숫자만 출력한다(내용 출력 없음).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}]/gu;

export function buildItems(data) {
  const names = Object.fromEntries((data.agents ?? []).map((a) => [a.key ?? a.name, String(a.display ?? a.name ?? "").replace(EMOJI, "").trim()]));
  const rooms = Object.fromEntries((data.rooms ?? []).map((r) => [r.id, String(r.name ?? r.id).replace(EMOJI, "").trim()]));
  const placeName = (place) => {
    if (place.startsWith("room:")) return "단톡 " + (rooms[place.slice(5)] || place.slice(5));
    if (place.startsWith("dm:")) return "개인톡 " + place.slice(3).split(",").map((k) => names[k] || k).join(" · ");
    return "#" + place;
  };
  const seen = new Map();
  const m = data.messages ?? {};
  for (const group of [m.channels, m.rooms, m.dms]) for (const rows of Object.values(group ?? {})) for (const x of rows) {
    if (!x || seen.has(x.id)) continue;
    const place = String(x.channel || "general");
    seen.set(x.id, { id: x.id, place, placeName: placeName(place), from: x.from, fromName: names[x.from] || String(x.fromName || x.from || "").replace(EMOJI, "").trim(), text: String(x.text ?? ""), replyTo: x.replyTo ?? null, ts: x.ts });
  }
  return [...seen.values()].sort((a, b) => a.id - b.id);
}

// App DO 가 받는 본문은 32KB 까지라 28KB 아래로 나눈다.
export function chunks(items, maxBytes = 28 * 1024, maxN = 400) {
  const out = []; let cur = [], size = 20;
  for (const it of items) {
    const n = Buffer.byteLength(JSON.stringify(it)) + 1;
    if (cur.length && (size + n > maxBytes || cur.length >= maxN)) { out.push(cur); cur = []; size = 20; }
    cur.push(it); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2], dry = process.argv.includes("--dry-run");
  if (!file) { console.error("사용법: node import-messages.mjs <파일>.hub-export.json [--dry-run]"); process.exit(2); }
  const items = buildItems(JSON.parse(readFileSync(file, "utf8")));
  const byType = items.reduce((a, x) => { const t = x.place.startsWith("dm:") ? "dm" : x.place.startsWith("room:") ? "room" : "channel"; a[t] = (a[t] || 0) + 1; return a; }, {});
  const parts = chunks(items);
  console.log(JSON.stringify({ source: { total: items.length, ...byType }, batches: parts.length }));
  if (dry) process.exit(0);
  const base = process.env.ATRIUM_URL, tokFile = process.env.ATRIUM_ADMIN_TOKEN_FILE;
  if (!base || !tokFile) { console.error("ATRIUM_URL, ATRIUM_ADMIN_TOKEN_FILE 가 필요해요"); process.exit(2); }
  const token = readFileSync(tokFile, "utf8").trim();
  const sum = { added: 0, duplicate: 0, invalid: 0 };
  for (const part of parts) {
    const r = await fetch(new URL("/api/admin/legacy/messages", base), { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ items: part }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("실패", r.status, j.error || ""); process.exit(1); }
    for (const k of Object.keys(sum)) sum[k] += j[k] || 0;
  }
  const st = await fetch(new URL("/api/admin/legacy/stats", base), { headers: { authorization: "Bearer " + token } }).then((r) => r.json());
  console.log(JSON.stringify({ result: sum, atrium: st }));
}
