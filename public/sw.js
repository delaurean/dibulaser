// Service Worker de dibu_laser: permite que el player siga funcionando sin wifi.
// - Trazos (/api/drawings/<id>) y estáticos: caché primero (no cambian nunca).
// - Lista y páginas: red primero (con timeout), caché si no hay conexión.
const CACHE = "dibu-laser-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, timeoutMs = 4000) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (!hit) throw err;
    // marca la respuesta para que la app sepa que está sin conexión
    const headers = new Headers(hit.headers);
    headers.set("X-DL-Offline", "1");
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
  }
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/") || /^\/api\/drawings\/[^/]+$/.test(url.pathname)) {
    e.respondWith(cacheFirst(req));
  } else if (req.mode === "navigate" || url.pathname === "/api/drawings") {
    e.respondWith(networkFirst(req));
  }
});
