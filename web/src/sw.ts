/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from "workbox-precaching";

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// Take over immediately so a deploy reaches open apps without closing every tab.
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("message", (e) => { if (e.data?.type === "SKIP_WAITING") self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// SPA navigation fallback (offline shell only; all data calls need the network).
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate") return;
  e.respondWith(fetch(e.request).catch(async () => (await caches.match("/index.html", { ignoreSearch: true })) ?? Response.error()));
});

interface PushMsg { title?: string; body?: string; url?: string; tag?: string; urgent?: boolean }

self.addEventListener("push", (e) => {
  let m: PushMsg = {};
  try { m = e.data?.json() ?? {}; } catch { m = { body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(m.title ?? "Emerging Seed Creche", {
    body: m.body ?? "",
    tag: m.tag,
    requireInteraction: !!m.urgent,
    ...(m.urgent ? { vibrate: [300, 120, 300, 120, 300], renotify: true } : {}),
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: m.url ?? "/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data?.url as string) ?? "/", self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if ("focus" in c) { await (c as WindowClient).navigate(url).catch(() => null); return (c as WindowClient).focus(); }
    }
    return self.clients.openWindow(url);
  })());
});
