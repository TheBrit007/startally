// Offline support for the Sail Star Counter web app. VERSION and FILES are filled in by tools/build_web.mjs,
// so the cache name changes whenever any file changes.
const VERSION = 'startally-web-396882c43427';
const FILES = [
  "./",
  "brand/apple-touch-icon.png",
  "brand/favicon-32.png",
  "brand/icon-192.png",
  "brand/icon-512.png",
  "brand/mark-square.svg",
  "brand/mark.svg",
  "brand/maskable-192.png",
  "brand/maskable-512.png",
  "carnival-rewards-guide.html",
  "fonts/OFL-Inter.txt",
  "fonts/OFL-PlusJakartaSans.txt",
  "fonts/inter.woff2",
  "fonts/plus-jakarta-sans.woff2",
  "icons/apple-touch-icon.png",
  "icons/favicon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/maskable-192.png",
  "icons/maskable-512.png",
  "index.html",
  "links.html",
  "manifest.webmanifest",
  "privacy.html",
  "shared/calc.js",
  "shared/catalogue.js",
  "shared/config.js",
  "shared/profile.js",
  "src/account.js",
  "src/folio.js",
  "src/planner.js",
  "src/pv.js",
  "src/share.js",
  "src/stats.js",
  "src/summary.js",
  "src/vault.js",
  "src/web.js",
  "web.css"
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first, so a new version shows on the next visit (not the one after). The cache is the
// offline copy: used when the network fails or takes over 4 seconds. Share links (?s=...) map to the page.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  if (new URL(req.url).pathname.startsWith('/api/')) return; // account requests always go to the server
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const cached = () => cache.match(req, { ignoreSearch: true });
    const net = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok && !new URL(req.url).search) cache.put(req, res.clone());
      return res;
    });
    const slow = new Promise((resolve) => { setTimeout(() => cached().then((c) => c && resolve(c)), 4000); });
    try {
      return await Promise.race([net, slow]);
    } catch {
      return (await cached()) || Response.error();
    }
  }));
});
