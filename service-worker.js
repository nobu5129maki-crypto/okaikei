const CACHE_NAME = "okaikei-shell-v2";
const PRECACHE = [
  "./login.html",
  "./login.css",
  "./login.js",
  "./manifest.webmanifest",
  "./icons/okaikei-android-192.png",
  "./icons/okaikei-iphone-180.png",
];

self.addEventListener("install", (event) => {
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.respondWith(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
    )).then(() => self.clients.claim()),
  );
});

function isProtectedAsset(url) {
  const path = url.pathname;
  return path.includes("/auth/asset.php")
    || path.endsWith("/app.css")
    || path.endsWith("/app.js");
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (isProtectedAsset(url)) {
    event.respondWith(
      fetch(event.request, { credentials: "same-origin" }).catch(() => Response.error()),
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const ok = response && response.status === 200 && response.type === "basic";
        const cacheable = ok && (
          url.pathname.endsWith(".png")
          || url.pathname.endsWith("login.css")
          || url.pathname.endsWith("login.js")
          || url.pathname.endsWith("login.html")
          || url.pathname.endsWith("manifest.webmanifest")
        );
        if (cacheable) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});