// 이탈리아 기차 알리미 — 서비스워커
// 역할: (1) 백그라운드 푸시 알림 수신·표시, (2) 앱 셸 캐싱(오프라인 기본 지원)

const CACHE_NAME = "train-alert-shell-v1";
const SHELL_FILES = ["/", "/index.html", "/style.css", "/app.js", "/manifest.json", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // API 요청은 항상 네트워크 우선 (실시간성이 중요하므로 캐시하지 않음)
  if (event.request.url.includes("/api/")) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request))
  );
});

// ---- 푸시 알림 수신 ----
self.addEventListener("push", (event) => {
  let payload = { title: "이탈리아 기차 알리미", body: "새로운 소식이 있습니다." };
  try {
    if (event.data) payload = event.data.json();
  } catch (err) {
    payload.body = event.data ? event.data.text() : payload.body;
  }

  const options = {
    body: payload.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.tag || "italy-train-alert",
    data: { url: payload.url || "/" },
    vibrate: [200, 100, 200],
    requireInteraction: true, // 여행 중 중요한 알림이므로 사용자가 확인할 때까지 유지
  };

  event.waitUntil(self.registration.showNotification(payload.title || "이탈리아 기차 알리미", options));
});

// ---- 알림 클릭 시 앱 열기 ----
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientsArr) => {
      for (const client of clientsArr) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(targetUrl);
    })
  );
});
