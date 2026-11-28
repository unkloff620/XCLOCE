"use client";
/*
 * Art preloading: the game shows only after its pictures are downloaded, and a section (yard, shop, bosses…)
 * opens only after its own pictures are there — no half-drawn scenes.
 * The URL must be exactly the one the screen uses (the browser caches by full URL, query included),
 * so the cache-busting versions live here and the screens take them from here.
 */
import { ASSET_FILES } from "./asset-manifest.ts";
import { versioned } from "./asset-version.ts";
import { ROOM_BACKDROP, ROOM_BG } from "../content/home-scene.ts";

/** cache-busting versions of redrawn art (bump when the picture changes) */
export const ART_VER = { heroPart: 26, hair: 8, wear: 35, items: 50, pepe: 2, tattoo: 27, monitor: 2, chair: 10, shop: 7 } as const;

/** the URL a screen really requests for a file from the manifest */
export function usedUrl(path: string): string {
  if (path.startsWith("/assets/hero/hair/")) return `${path}?v=${ART_VER.hair}`;
  if (path.startsWith("/assets/hero/wear/")) return `${path}?v=${ART_VER.wear}`;
  if (path.startsWith("/assets/hero/tattoo/")) return `${path}?v=${ART_VER.tattoo}`;
  if (path.startsWith("/assets/hero/")) return `${path}?v=${ART_VER.heroPart}`;
  if (path.startsWith("/assets/items/")) return `${path}?v=${ART_VER.items}`;
  if (path.startsWith("/assets/shop/v2/")) return `${path}?v=${ART_VER.shop}`;
  if (path.startsWith("/bosses/pepe/")) return `${path}?v=${ART_VER.pepe}`;
  if (/^\/assets\/home\/(thumb\/)?monitor-/.test(path)) return `${path}?v=${ART_VER.monitor}`;
  if (/^\/assets\/home\/(thumb\/)?chair-/.test(path)) return `${path}?v=${ART_VER.chair}`;
  return path;
}

export type Section = "core" | "home" | "yard" | "shop" | "bosses" | "locations";

function sectionOf(path: string): Section {
  const dir = path.split("/")[2] ?? "";
  if (path.startsWith("/bosses/") || dir === "arena") return "bosses";
  if (dir === "yard") return "yard";
  if (dir === "shop") return "shop";
  if (dir === "locations") return "locations";
  if (dir === "home" || dir === "pc") return "home";
  return "core"; // hero, items, ui, nav
}

/** the section a route belongs to (its pictures must be ready before it shows) */
export function sectionOfRoute(route: string): Section | null {
  if (route === "/") return "home";
  if (route.startsWith("/yard")) return "yard";
  if (route.startsWith("/shop")) return "shop";
  if (route.startsWith("/bosses") || route.startsWith("/event")) return "bosses";
  if (route.startsWith("/locations")) return "locations";
  return null;
}

/** Hero art comes in many variants (6 skin tones × parts, 8 hair colours × hats): only the player's own are fetched. */
export interface LookLite { hair: string; hairColor: number; skin: number; /** inked tattoos: their pictures load at entry */ tattoos?: string[] }
function wanted(path: string, look: LookLite | null): boolean {
  if (!look) return true;
  const skinDir = path.match(/^\/assets\/hero\/skin-(\d+)\//);
  if (skinDir) return Number(skinDir[1]) === look.skin;
  const hair = path.match(/^\/assets\/hero\/hair\/([a-z]+)-(\d+)/);
  if (hair) return hair[1] === look.hair && Number(hair[2]) === look.hairColor;
  return true;
}

export function urlsFor(sections: Section[] | "all", look: LookLite | null): string[] {
  return ASSET_FILES.filter((p) => (sections === "all" || sections.includes(sectionOf(p))) && wanted(p, look)).map(usedUrl);
}

/** pictures the home screen does not need at once: they come in the background after the game shows */
/** other screens' own pictures (not on the home screen; ≈13 MB, the camps' ≈9): their screens load them, and warm() in the background */
const SCREENS_OWN = ["/assets/raids/", "/assets/biz/", "/assets/bandit/", "/assets/masters/", "/assets/fortune/", "/assets/craft/", "/assets/guide/", "/assets/bossbox/"];
const LATER = ["/assets/ui/dossier-", "/assets/hero/tattoo/", "/assets/items/", "/assets/stash/", "/assets/talents/", "/assets/slots/", "/assets/upgrader/", "/assets/cards/", "/assets/chips/", "/assets/door/", "/assets/updates/", ...SCREENS_OWN];
/**
 * What the game waits for on entry: the hero, the interface and the home (+ today's «Что нового» pictures);
 * everything else (laterUrls) loads in the background — a section still opens only once its own pictures are there.
 */
/** of the home rooms' pictures only the player's own room is needed at once */
function otherRoom(p: string, room: string) {
  if (!/^\/assets\/home\/(room-|[a-z0-9]+-sky)/.test(p)) return false;
  const mine = [ROOM_BG[room] ?? ROOM_BG.basic, ROOM_BACKDROP[room] ?? ROOM_BACKDROP.basic, `${room}-sky`];
  return !mine.some((n) => p === `/assets/home/${n}.webp`);
}
/** the home rooms that are a boss's live fight room: their pictures live with his arena (art/home-scene.tsx) */
const LIVE_ROOM_ARENA: Record<string, string> = { vault: "knyaz", acidyard: "utilizator", forge: "solntse", workshop: "nitka", lab: "himik", psycho: "psih", coder: "fokus", dojo: "botsman" };
/**
 * Everything the first screen needs, in ONE download with one progress to 100% (the user 2026-11-27: it used to run
 * twice when the game opened on another screen — the entry, then that screen's own): the hero, the interface, the home
 * and the player's room (a live boss room's own pictures too) — and the section of the screen the game opens on.
 */
export function entryUrls(look: LookLite | null, today: string, room: string, route = "/"): string[] {
  const arena = LIVE_ROOM_ARENA[room];
  const first = sectionOfRoute(route);
  const base = ASSET_FILES.filter((p) => ["core", "home"].includes(sectionOf(p)) && wanted(p, look) && !otherRoom(p, room)
    && (!LATER.some((d) => p.startsWith(d)) || p.startsWith(`/assets/updates/${today}`) || (look?.tattoos ?? []).some((t) => p === `/assets/hero/tattoo/${t}.webp`))).map(usedUrl);
  const live = arena ? ASSET_FILES.filter((p) => p.startsWith(`/assets/arena/${arena}/`)).map(usedUrl) : [];
  const section = first && first !== "home" ? routeUrls(route, look, room) : [];
  return [...new Set([...base, ...live, ...section])];
}
/**
 * What the screen at this route waits for (the user 2026-11-29: «Боссы» took long — it waited for every boss's art and
 * arena, ≈20 MB, 775 files): a boss's own screen — his pictures and his arena; the bosses' list — nothing of its own
 * (the route loader waits for the pictures actually on the screen); a location — its picture; the locations' list —
 * the cards. The other sections as a whole (the yard, the shop: light).
 */
export function routeUrls(route: string, look: LookLite | null, room: string): string[] {
  const section = sectionOfRoute(route);
  if (!section) return [];
  if (section === "bosses") {
    const id = route.match(/^\/bosses\/([a-z0-9-]+)/)?.[1];
    if (!id) return [];
    return ASSET_FILES.filter((p) => p.startsWith(`/bosses/${id}/`) || p.startsWith(`/bosses/${id}-`) || p === `/assets/arena/${id}.webp` || p.startsWith(`/assets/arena/${id}/`)).map(usedUrl);
  }
  if (section === "locations") {
    const id = route.match(/^\/locations\/([a-z0-9-]+)/)?.[1];
    return ASSET_FILES.filter((p) => p.startsWith("/assets/locations/") && (id ? p === `/assets/locations/${id}.webp` : !/^\/assets\/locations\/[a-z0-9]+\.webp$/.test(p))).map(usedUrl);
  }
  return sectionUrls(section, look, room);
}
/** what a section's screen waits for (the home: only the player's own room) */
export function sectionUrls(section: Section, look: LookLite | null, room: string): string[] {
  return ASSET_FILES.filter((p) => sectionOf(p) === section && wanted(p, look) && !(section === "home" && otherRoom(p, room))).map(usedUrl);
}
/**
 * Pictures never fetched in the background: the ~400 tattoo pieces and their item icons (~17 MB), the editor's place
 * pictures and the old «Что нового» — a screen that shows one loads it itself, the rest of the game does not wait for them.
 */
const ON_DEMAND = ["/assets/hero/tattoo/", "/assets/items/tat-", "/assets/updates/"];
/**
 * What comes in the background after the game has shown: only the screens a player goes to first and that are light —
 * the yard and the shop (≈4 MB). Everything else (the bosses ≈8 MB, the locations, the editors' icons, the cases…) is
 * fetched when its screen opens: the old «download the whole game in the background» (≈30 MB) cost phones their data,
 * memory and battery in the first minutes.
 */
const BACKGROUND: Section[] = ["yard", "shop"];
export function laterUrls(look: LookLite | null): string[] {
  return urlsFor(BACKGROUND, look).filter((u) => !done.has(u) && !ON_DEMAND.some((d) => u.startsWith(d)));
}

/**
 * The bigger sections (the bosses' arenas, the locations, the cases…) downloaded quietly after the game has settled —
 * downloaded only, not unpacked (no memory spent): a screen opened later finds them on the phone. Only on a good
 * connection without «save data», one at a time; a picture already on the phone costs nothing.
 */
const WARM: Section[] = ["bosses", "locations"];
export function warmUrls(look: LookLite | null): string[] {
  const own = ASSET_FILES.filter((p) => SCREENS_OWN.some((d) => p.startsWith(d))).map(usedUrl);
  return [...urlsFor(WARM, look), ...own].filter((u) => !done.has(u) && !ON_DEMAND.some((d) => u.startsWith(d)));
}
export async function warm(urls: string[]): Promise<void> {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (c?.saveData || (c?.effectiveType && c.effectiveType !== "4g")) return;
  for (const u of urls) {
    if (document.hidden) await new Promise<void>((r) => document.addEventListener("visibilitychange", () => r(), { once: true }));
    try { await fetch(versioned(u), { priority: "low" } as RequestInit); } catch { /* offline: the screen loads it itself */ }
  }
}

const done = new Set<string>();
const pending = new Map<string, Promise<void>>();

function loadOne(url: string): Promise<void> {
  if (done.has(url)) return Promise.resolve();
  const p0 = pending.get(url);
  if (p0) return p0;
  const p = new Promise<void>((resolve) => {
    const img = new Image();
    const finish = () => {
      clearTimeout(timer);
      done.add(url); // a broken or slow picture must not lock the game: it counts as done either way
      pending.delete(url);
      resolve();
    };
    const timer = setTimeout(finish, 15_000);
    img.onload = () => (img.decode ? img.decode().catch(() => undefined).then(finish) : finish());
    img.onerror = finish;
    img.src = url;
  });
  pending.set(url, p);
  return p;
}

export const isLoaded = (urls: string[]) => urls.every((u) => done.has(u));

/** Downloads the pictures, `lanes` at a time (6); onProgress(done, total, url just finished) after each one. */
export async function preload(urls: string[], onProgress?: (n: number, total: number, url: string | null) => void, lanes = 6): Promise<void> {
  const list = [...new Set(urls)];
  let n = list.filter((u) => done.has(u)).length;
  onProgress?.(n, list.length, null);
  const queue = list.filter((u) => !done.has(u));
  const worker = async () => {
    for (let u = queue.shift(); u; u = queue.shift()) {
      await loadOne(u);
      onProgress?.(++n, list.length, u);
    }
  };
  await Promise.all(Array.from({ length: lanes }, worker));
}
