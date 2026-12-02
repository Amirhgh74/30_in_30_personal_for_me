// Service worker: makes the whole app work with no connection.
// Bump CACHE_VERSION on every push. The new worker installs, deletes the old
// caches and takes over on the next launch, which is how content changes in
// data/activities.json reach her phone.
//
// Photos are NEVER cached here — they live in IndexedDB.

const CACHE_VERSION = "30in30-v1";

const PRECACHE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/config.js",
  "./js/copy.js",
  "./js/scheduler.js",
  "./js/store.js",
  "./js/photos.js",
  "./data/activities.json",
  "./fonts/fraunces-variable.woff2",
  "./fonts/dm-sans-variable.woff2",
  "./vendor/jszip.min.js",
  "./assets/icon.svg",
  "./assets/icon-square.svg",
  "./assets/icon-maskable.svg",
  "./assets/logo-wordmark.svg",
  "./assets/logo-wordmark-dark.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/icon-maskable-512.png",
  "./assets/apple-touch-icon.png",
  "./assets/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      // One at a time so a single 404 cannot abort the whole install.
      await Promise.all(
        PRECACHE.map(async (path) => {
          try {
            await cache.add(new Request(path, { cache: "reload" }));
          } catch (error) {
            console.warn("[sw] could not precache", path, error);
          }
        }),
      );
      // No skipWaiting on purpose: the new worker waits until the app is next
      // launched, so a running session never has its files swapped underneath
      // it (and its cache deleted) halfway through.
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name !== CACHE_VERSION).map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // links in activities go straight out

  // Navigations always land on the app shell, online or off.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        return (
          (await cache.match("./index.html", { ignoreSearch: true })) ||
          (await cache.match("./", { ignoreSearch: true })) ||
          fetch(request)
        );
      })(),
    );
    return;
  }

  // Cache first for app files; anything new is added as it is fetched.
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok && response.type === "basic") cache.put(request, response.clone());
        return response;
      } catch (error) {
        return new Response("", { status: 504, statusText: "Offline" });
      }
    })(),
  );
});
