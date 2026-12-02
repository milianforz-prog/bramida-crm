/* PWA service worker: show push/notification clicks */
self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open("wbm-v1").then((c) => c.addAll(["/", "/index.html", "/app.js", "/styles.css"])));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(self.clients.claim());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const c of clients) {
        if ("focus" in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow("/");
    })
  );
});

self.addEventListener("push", (e) => {
  let data = { title: "Whale Monitor", body: "Событие" };
  try {
    if (e.data) data = { ...data, ...e.data.json() };
  } catch (_) {
    if (e.data) data.body = e.data.text();
  }
  e.waitUntil(
    self.registration.showNotification(data.title || "Whale Monitor", {
      body: data.body || "",
      icon: "/icon.svg",
      badge: "/icon.svg",
      data,
    })
  );
});
