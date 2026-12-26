// Offline support: the app shell is cached; API calls always go to the network.
const CACHE = "transgoods-2.4.0";
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/api.js", "/i18n.js", "/map.js", "/icons/icon.svg", "/manifest.webmanifest",
  "/vendor/leaflet-1.9.4/leaflet.js", "/vendor/leaflet-1.9.4/leaflet.css"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // Network first, so updates arrive at once; the cache is the fallback when offline.
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match("/index.html"))),
  );
});

// Phone notifications: a new job for drivers, booking updates for customers.
self.addEventListener("push", (e) => {
  let msg = { title: "TransGoods", body: "You have an update." };
  try { msg = { ...msg, ...e.data.json() }; } catch { /* keep the default text */ }
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      if (wins.some((w) => w.visibilityState === "visible")) return; // the open app already shows it live
      return self.registration.showNotification(msg.title, {
        body: msg.body, tag: msg.tag, renotify: Boolean(msg.tag), icon: "/icons/icon.svg", badge: "/icons/icon.svg", data: { url: "/" },
      });
    }),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => new URL(w.url).origin === location.origin);
      return open ? open.focus() : self.clients.openWindow("/");
    }),
  );
});
