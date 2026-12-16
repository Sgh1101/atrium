// Atrium 알림용 서비스 워커 (닫아도 오는 알림). 캐시·요청 가로채기는 하지 않는다. 범위: /parity/
// 서버가 보낸 내용(암호화됨, 브라우저가 풀어 줌) { t: 제목, b: 본문, v: 열 화면(#/…), force: 시험 알림 }
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  const view = typeof d.v === "string" && d.v.startsWith("#/") ? d.v : "#/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    if (!d.force && list.some((c) => c.visibilityState === "visible")) return; // 화면을 보고 있으면 띄우지 않음
    return self.registration.showNotification(String(d.t || "Atrium").slice(0, 80), {
      body: String(d.b || "새 글이 왔어요").slice(0, 200), icon: "/icon.svg", badge: "/icon.svg", tag: "atrium:" + view, renotify: true, data: { view },
    });
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const view = (e.notification.data && e.notification.data.view) || "#/";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (w) { w.navigate ? w.navigate("/" + view).catch(() => {}) : null; return w.focus(); }
    return self.clients.openWindow("/" + view);
  }));
});
