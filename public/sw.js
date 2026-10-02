/* Chiz Service Worker — basit cache stratejisi */
const CACHE = "chiz-v2";
const ASSETS = ["/", "/manifest.json", "/icon.png", "/icon-192.png", "/picker.html", "/rnnoise/index.js", "/rnnoise/workletProcessor.js", "/rnnoise/rnnoise.wasm", "/rnnoise/rnnoise_simd.wasm", "/rnnoise/gtcrn.wasm", "/rnnoise/gtcrn/workletProcessor.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // sadece lokal cache
  e.respondWith(
    fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then(r => r || Response.error()))
  );
});
