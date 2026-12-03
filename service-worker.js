// Gelişim Takip service worker.
// - Uygulama kabuğu (aynı kaynaktaki statik dosyalar) önbelleğe alınır.
// - Sayfa istekleri önce ağdan, ağ yoksa önbellekten sunulur (her zaman güncel sürüm).
// - Manifest ve simge dosyaları önce ağdan alınır: yönetici simgeyi değiştirince eski simge önbellekte kalmaz.
// - Supabase/CDN gibi başka kaynaklara giden istekler ve GET dışı istekler ASLA önbelleğe alınmaz.
const CACHE_NAME = "gelisim-takip-v2";
const APP_SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-32.png", "./apple-touch-icon.png"];
const NETWORK_FIRST = /(?:^|\/)(?:manifest\.json|icon-\d+\.png|apple-touch-icon\.png)$/;

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(res => {
          // Yalnızca uygulama kabuğunun başarılı yanıtını önbelleğe yaz (404/500 veya başka sayfa değil).
          const scope = new URL(self.registration.scope);
          const isShell = url.pathname === scope.pathname || url.pathname === scope.pathname + "index.html";
          if (res && res.ok && isShell) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(c => c.put("./index.html", copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  if (NETWORK_FIRST.test(url.pathname)) {
    event.respondWith(
      fetch(req, { cache: "no-cache" })
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(c => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// Bildirime tıklanınca uygulamayı öne getir.
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ("focus" in c) return c.focus();
      }
      return self.clients.openWindow ? self.clients.openWindow("./") : undefined;
    })
  );
});
