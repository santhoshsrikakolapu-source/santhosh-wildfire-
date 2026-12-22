const CACHE_NAME = "fireline-blackout-v5";
const ASSETS = [
  "/",
  "/static/styles.css",
  "/static/app.js",
  "/static/wildlife.js",
  "/static/emergency.js",
  "/static/geomap.js",
  "/static/upgrade.js",
  "/static/cinema.js",
  "/static/audio-library.js",
  "/static/holo3d.js",
  "/static/manifest.json",
  "/api/overview",
  "/api/data-quality",
  "/api/reliability",
  "/api/metrics",
  "/api/containment",
  "/api/terrain",
  "/api/grid/CAL01/18",
  "/api/grid/CAL01/30",
  "/api/grid/CAL01/42",
  "/api/grid/CAL01/54",
  "/api/grid/CAL01/66",
  "/api/exports/BLIND01_predictions.csv",
  "/api/exports/BLIND02_predictions.csv",
  "/api/exports/blind_predictions_all.csv"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(ASSETS.map((url) => cache.add(url)))
    )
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
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(event.request))
  );
});
