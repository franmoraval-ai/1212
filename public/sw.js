const STATIC_CACHE_NAME = "ho-seguridad-static-v12";
const APP_CACHE_PREFIX = "ho-seguridad-";
const PUBLIC_STATIC_ASSETS = ["/field-v1.html", "/field-v1.js", "/field-key-v1.js", "/manifest.webmanifest", "/brand-logo.png", "/icons/icon-192.png", "/icons/icon-512.png"];

function clearAuthenticatedCaches() {
  return caches.keys().then((keys) => Promise.all(
    keys
      .filter((key) => key.startsWith(APP_CACHE_PREFIX) && key !== STATIC_CACHE_NAME)
      .map((key) => caches.delete(key))
  ));
}

function offlineNavigationResponse() {
  return new Response(
    "<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><title>Sin conexión</title><body><h1>Sin conexión</h1><p>Conéctese para abrir esta pantalla.</p></body></html>",
    { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE_NAME).then((cache) => cache.addAll(PUBLIC_STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(clearAuthenticatedCaches());
  self.clients.claim();
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "CLEAR_AUTH_CACHE") event.waitUntil(clearAuthenticatedCaches());
});

// Background Sync: when connectivity returns, wake any open client so it can
// flush its localStorage-backed offline queues. The queues live in the page
// (localStorage is not accessible from the SW), so the SW only nudges clients.
self.addEventListener("sync", (event) => {
  if (event.tag !== "flush-offline-queue") return;
  event.waitUntil(
    self.clients
      .matchAll({ includeUncontrolled: true, type: "window" })
      .then((clients) => {
        clients.forEach((client) => client.postMessage({ type: "FLUSH_OFFLINE_QUEUE" }));
      })
  );
});

// Web Push: mostrar la notificación entrante enviada por /api/push/*.
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (err) {
    payload = { title: "HO Seguridad", body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "HO Seguridad";
  const options = {
    body: payload.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.tag || "ho-seguridad",
    renotify: Boolean(payload.tag),
    data: { url: payload.url || "/" },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || "/";

  event.waitUntil(
    self.clients.matchAll({ includeUncontrolled: true, type: "window" }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.postMessage({ type: "PUSH_NAVIGATE", url: targetUrl });
          return client.focus();
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(targetUrl) : undefined;
    })
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // Never cache or replay document responses: they can be personalized by session.
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request).catch(async () => {
      if (["/", "/supervision", "/supervision/", "/field-v1.html"].includes(url.pathname)) {
        const cache = await caches.open(STATIC_CACHE_NAME);
        const shell = await cache.match("/field-v1.html");
        if (shell) return shell;
      }
      return offlineNavigationResponse();
    }));
    return;
  }

  const isStaticAsset = ["script", "style", "image", "font"].includes(event.request.destination)
    || PUBLIC_STATIC_ASSETS.includes(url.pathname);
  if (!isStaticAsset) return;

  event.respondWith(
    caches.open(STATIC_CACHE_NAME).then((cache) => cache.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (!response || response.status !== 200 || response.type !== "basic") return response;
        cache.put(event.request, response.clone());
        return response;
      });
    }))
  );
});
