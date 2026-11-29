"use client";
/*
 * The full download, like real games (the user 2026-11-29): before the game opens, every picture it has is downloaded
 * into the game's own store on the phone (the cache of public/sw.js, which serves them from there) — the first time the
 * whole game (≈180 MB), after an update only the pictures that changed («Загрузка обновления: 2,4 МБ»). Then every
 * screen opens at once, nothing is fetched while playing.
 * Only where the store works (a service worker: Android, desktop); Telegram on iPhone has none — there the game loads
 * the pictures screen by screen as before (preload.ts).
 * Each picture is kept under its versioned address «/path?h=<hash>» (asset-version.ts); a redrawn one gets a new
 * address, and the old versions are deleted here after the download.
 */
import { ASSET_FILES } from "./asset-manifest.ts";
import { hashOf } from "./asset-version.ts";
import type { LookLite } from "./preload.ts";
import { SW_ON } from "./sw-register.ts";

/** the store's name: the same as in public/sw.js */
const CACHE = "xc-art-v1";
const LANES = 12;
/** one file given up after this; the whole download after this long with no file done */
const FILE_MS = 20_000, STALL_MS = 30_000;

export const packSupported = () =>
  SW_ON && typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof caches !== "undefined";

export interface PackProgress { done: number; total: number; /** the first download (the whole game) or an update */ first: boolean; url: string | null }

/** waits (a few seconds at most) until the store's worker serves this page, so what follows comes from the phone */
async function controlled(ms = 4000): Promise<void> {
  if (navigator.serviceWorker.controller) return;
  await Promise.race([
    new Promise<void>((r) => navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true })),
    new Promise<void>((r) => setTimeout(r, ms)),
  ]);
}

/**
 * Downloads every picture the phone does not have yet; onProgress in bytes. Never throws: a picture that fails is
 * left for its screen to load. Resolves when all are tried.
 */
export async function downloadPack(look: LookLite | null, onProgress: (p: PackProgress) => void): Promise<void> {
  if (!packSupported()) return;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    const sizes = await fetch("/asset-sizes.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { sizes: number[] } | null;
    const c = await caches.open(CACHE);
    const have = new Set((await c.keys()).map((k) => k.url));
    const origin = location.origin;
    const want: { url: string; size: number }[] = [];
    ASSET_FILES.forEach((path, i) => {
      // every picture but the other skin tones (one skin tone for everyone now: home.ts normalizeLook)
      if (path.startsWith("/assets/hero/skin-") && !(look && path.startsWith(`/assets/hero/skin-${look.skin}/`))) return;
      const h = hashOf(path);
      if (!h) return;
      want.push({ url: `${origin}${path}?h=${h}`, size: sizes?.sizes[i] ?? 20_000 });
    });
    const missing = want.filter((w) => !have.has(w.url));
    const total = missing.reduce((s, w) => s + w.size, 0);
    const first = missing.length > want.length * 0.5;
    let done = 0;
    onProgress({ done, total, first, url: null });
    if (missing.length) {
      const queue = missing.slice();
      let last = Date.now();
      const lane = async () => {
        for (let w = queue.shift(); w; w = queue.shift()) {
          // a file that hangs is given up after a while (its screen loads it later), never the whole download
          const ab = new AbortController();
          const t = setTimeout(() => ab.abort(), FILE_MS);
          try {
            // «&pack» — straight from the network, past the store's worker (it would save it a second time, scanning the
            // whole store for each file — 20 minutes for the game); only into the store, not into the browser's cache too
            const res = await fetch(`${w.url}&pack`, { signal: ab.signal, cache: "no-store" });
            if (res.ok) await c.put(w.url, res);
          } catch { /* offline or a broken file: its screen loads it later */ }
          clearTimeout(t);
          done += w.size;
          last = Date.now();
          onProgress({ done, total, first, url: w.url.slice(origin.length) });
        }
      };
      // no progress at all for a long time (the network is gone): the game opens, the rest comes on the next start
      let stop: () => void = () => {};
      const stalled = new Promise<void>((r) => { const i = setInterval(() => { if (Date.now() - last > STALL_MS) { clearInterval(i); queue.length = 0; r(); } }, 2000); stop = () => { clearInterval(i); r(); }; });
      await Promise.race([Promise.all(Array.from({ length: LANES }, lane)).then(() => stop()), stalled]);
    }
    // the old versions of redrawn pictures, and the copies under other addresses, go
    const keep = new Set(want.map((w) => w.url));
    for (const k of await c.keys()) if (/[?&]h=/.test(k.url) && !keep.has(k.url)) void c.delete(k);
    await controlled();
  } catch { /* the store refused (no room, private mode): the game loads screen by screen */ }
}
