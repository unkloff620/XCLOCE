/*
 * The game's own picture store (the user 2026-11-29): the pictures downloaded once stay on the phone in the game's own
 * cache, which Telegram does not clean — the next visit takes them from there, without the network.
 * Only pictures (/assets/…, /bosses/….webp|png|jpg); the pages, the code and the game's data always go to the server.
 *   «?h=<hash>» addresses (src/client/asset-version.ts) never change: from the cache, the network only for a new one;
 *     the older versions of the same picture are dropped by the full download at the next start.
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
  // the older versions of a redrawn picture are dropped by the full download (art-pack.ts) at the next start — looking
  // through the whole store on every save made each one slow
  if (++puts % 500 === 0) await trim(c);
}

self.addEventListener("fetch", (e) => {
  if (OFF || e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // not ours, or the full download's own request (src/client/art-pack.ts saves it itself)
  if (!isArt(url) || url.searchParams.has("pack")) return;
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
