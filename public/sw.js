// AgentHub service worker.
//
// It does two things: shows an offline page when the network is gone, and keeps the build's own static files
// (hashed JavaScript, CSS, fonts, icons) so the app opens faster.
//
// It NEVER stores pages, API responses, live-update streams, attachments, or anything else that belongs to a user.
// The only cached URLs are /offline, /en/offline, /_next/static/* and /icons/*. tests prove this (e2e/security.ts).

const CACHE = "agenthub-static-v1";
// One offline page per language. Keep this list in step with src/i18n/config.ts.
const OFFLINE_URLS = ["/offline", "/en/offline"];
const offlineFor = (pathname) => (pathname === "/en" || pathname.startsWith("/en/") ? "/en/offline" : "/offline");

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(OFFLINE_URLS.map((url) => new Request(url, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("agenthub-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // A page the network cannot reach: the offline page. Online, the page itself is never kept.
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(offlineFor(url.pathname))));
    return;
  }

  // Files whose names carry a content hash: safe to serve from the cache forever.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
      }),
    );
  }
  // Everything else (API, attachments, event streams) is not touched: the browser handles it as if there were no worker.
});

// --- Push notifications ---------------------------------------------------------
// The payload is only { title, url } (the server never puts content in it). Tapping the notification opens that page.

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // Not JSON: show a generic notice rather than nothing (browsers require a notification for every push).
  }
  event.waitUntil(
    self.registration.showNotification(typeof data.title === "string" ? data.title : "AgentHub", {
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: typeof data.url === "string" ? data.url : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Same-origin paths only: a notification can never send the user to another site.
  const raw = (event.notification.data && event.notification.data.url) || "/";
  const target = new URL(raw, self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url === url && "focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    }),
  );
});
