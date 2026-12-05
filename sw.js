/* Service worker for Household Accounts PWA.
 *
 * HOW TO PUBLISH AN UPDATE: after you change any app file (index.html, app.js,
 * styles.css, ...), bump APP_VERSION below. Installed apps then download the new
 * files in the background and show a "A new version is ready — Reload" bar.
 */
const APP_VERSION = "2.0.0";
const SHELL_CACHE = "hh-shell-" + APP_VERSION;
const LIB_CACHE = "hh-lib-v1"; // Firebase SDK files from gstatic.com

const SHELL_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./firebase-config.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      // cache: "reload" skips the browser HTTP cache so GitHub Pages cannot hand us stale files
      Promise.all(SHELL_FILES.map((url) =>
        fetch(new Request(url, { cache: "reload" })).then((res) => {
          if (!res.ok) throw new Error("Failed to cache " + url);
          return cache.put(url, res);
        })
      ))
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k.startsWith("hh-shell-") && k !== SHELL_CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Firebase SDK modules: stale-while-revalidate so the app also opens offline.
  if (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) {
    event.respondWith(
      caches.open(LIB_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const network = fetch(req).then((res) => {
            if (res && res.ok) cache.put(req, res.clone());
            return res;
          }).catch(() => cached);
          return cached || network;
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return; // Firestore / Auth traffic goes straight to the network

  // Page navigations: serve the cached app shell.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then((cached) => cached || fetch(req))
    );
    return;
  }

  // Same-origin files: cache first, then network.
  event.respondWith(
    caches.match(req).then((cached) => cached || fetch(req))
  );
});

