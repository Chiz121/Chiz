/* Chiz service worker: cache only the offline app shell and static assets. */
const CACHE = "chiz-v8";
const ASSETS = [
  "/", "/index.html", "/crypto.js", "/room-activities.js", "/room-join-sound.js", "/manifest.json", "/icon.png", "/icon-192.png", "/picker.html",
  "/rnnoise/index.js", "/rnnoise/workletProcessor.js", "/rnnoise/rnnoise.wasm",
  "/rnnoise/rnnoise_simd.wasm", "/rnnoise/gtcrn.wasm", "/rnnoise/gtcrn/workletProcessor.js"
];
const SHELL = new Set(ASSETS);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || !SHELL.has(url.pathname)) return;
  event.respondWith(fetch(request).then(response => {
    if (response.ok) caches.open(CACHE).then(cache => cache.put(request, response.clone()));
    return response;
  }).catch(async () => (await caches.match(request)) || Response.error()));
});
