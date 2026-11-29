/*
 * The game's own picture store (the user 2026-11-29): the pictures downloaded once stay on the phone in the game's own
 * cache, which Telegram does not clean — the next visit takes them from there, without the network.
 * Only pictures (/assets/…, /bosses/….webp|png|jpg); the pages, the code and the game's data always go to the server.
 *   «?h=<hash>» addresses (src/client/asset-version.ts) never change: from the cache, the network only for a new one;
 *     the older versions of the same picture are dropped when a new one comes.
 *     kept under one address «/path?h=<hash>» whatever else the screen adds (?v=…): the full download (src/client/art-pack.ts)
 *     fills the store with those before the game opens.
 *   plain addresses (the CSS files' pictures): from the cache at once (any version of that file), refreshed in the background.
 *
 * TO TURN IT OFF for every player: OFF = true (and SW_ON = false in src/client/sw-register.ts) — on the next visit it
 * deletes its cache and itself. Nothing else depends on it: the game works the same without it.
 */
const OFF = false;
const CACHE = "xc-art-v1";
const MAX = 20000; // pictures kept at most (the oldest go first) — the whole game fits (src/client/art-pack.ts)

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    if (OFF) {
      for (const k of await caches.keys()) await caches.delete(k);
      await self.registration.unregister();
      return;
    }
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isArt = (u) => u.origin === self.location.origin && (u.pathname.startsWith("/assets/") || /^\/bosses\/.+\.(webp|png|jpe?g)$/.test(u.pathname));

let puts = 0;
async function trim(c) {
  const keys = await c.keys();
  for (let i = 0; i < keys.length - MAX; i++) await c.delete(keys[i]);
}
async function store(c, req, res, url) {
  if (!res || !res.ok || res.type !== "basic") return;
  await c.put(req, res);
  // a new version of a picture: the older ones go
  if (url.searchParams.has("h")) {
    for (const k of await c.keys(req, { ignoreSearch: true })) if (k.url !== req.url) await c.delete(k);
  }
  if (++puts % 200 === 0) await trim(c);
}

self.addEventListener("fetch", (e) => {
  if (OFF || e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (!isArt(url)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const h = url.searchParams.get("h");
    if (h) {
      const key = `${url.origin}${url.pathname}?h=${h}`;
      const hit = await c.match(key);
      if (hit) return hit;
      const res = await fetch(e.request);
      e.waitUntil(store(c, new Request(key), res.clone(), new URL(key)).catch(() => {}));
      return res;
    }
    const hit = (await c.match(e.request)) ?? (await c.match(e.request, { ignoreSearch: true }));
    const fresh = fetch(e.request).then((res) => { e.waitUntil(store(c, e.request, res.clone(), url).catch(() => {})); return res; });
    if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
    return fresh;
  })());
});
