/*
 * The pictures' versioned addresses (the user 2026-11-29: the game should load like other Telegram games).
 * Every picture under /assets and /bosses gets «?h=<its content hash>» (tools/asset-manifest.mjs): the server tells the
 * browser to keep such an address forever (next.config.ts), and a redrawn picture has a new hash — a new address —
 * by itself, so no one ever sees an old one and no one asks the server again for an unchanged one.
 *
 * The screens keep writing plain «/assets/…» addresses: installAssetVersions() puts the hash on at the one place they
 * all go through — the browser's own setters (an <img>'s src, an SVG <image>'s href, an inline style's url(…)).
 * Pictures referenced from the CSS files keep their plain address (a day's cache, and the service worker, sw.js).
 * To turn it off: ASSET_VERSIONS = false (the plain addresses again; nothing else changes).
 */
import { ASSET_FILES, ASSET_HASH } from "./asset-manifest.ts";

export const ASSET_VERSIONS = true;

let map: Map<string, string> | null = null;
export function hashOf(path: string): string | undefined {
  if (!map) {
    map = new Map();
    for (let i = 0; i < ASSET_FILES.length; i++) map.set(ASSET_FILES[i], ASSET_HASH.slice(i * 6, i * 6 + 6));
  }
  return map.get(path);
}

/** «/assets/x.webp?v=3» → «/assets/x.webp?v=3&h=1a2b3c»; anything else (another site, no such file, done already) as is */
export function versioned(url: string): string {
  if (!ASSET_VERSIONS || typeof url !== "string" || (url.indexOf("/assets/") < 0 && url.indexOf("/bosses/") < 0) || /[?&]h=/.test(url)) return url;
  let origin = "", rest = url;
  if (!url.startsWith("/")) {
    if (typeof location === "undefined" || !url.startsWith(location.origin + "/")) return url;
    origin = location.origin;
    rest = url.slice(origin.length);
  }
  const cut = rest.search(/[?#]/);
  const path = cut < 0 ? rest : rest.slice(0, cut);
  const h = hashOf(path);
  if (!h) return url;
  const tail = cut < 0 ? "" : rest.slice(cut);
  const hashAt = tail.indexOf("#");
  const query = hashAt < 0 ? tail : tail.slice(0, hashAt), frag = hashAt < 0 ? "" : tail.slice(hashAt);
  return `${origin}${path}${query ? `${query}&` : "?"}h=${h}${frag}`;
}

const cssUrls = (v: unknown) =>
  typeof v === "string" && v.includes("url(") ? v.replace(/url\((['"]?)([^'")]+)\1\)/g, (_m, q: string, u: string) => `url(${q}${versioned(u)}${q})`) : v;

const URL_ATTRS = new Set(["src", "href", "xlink:href", "poster"]);
const STYLE_PROPS = ["background", "backgroundImage", "maskImage", "webkitMaskImage", "WebkitMaskImage", "borderImage", "borderImageSource", "listStyleImage", "cursor", "content", "cssText"];

/** puts the versions on everywhere a picture's address enters the page (once, before the first render) */
export function installAssetVersions() {
  if (!ASSET_VERSIONS || typeof window === "undefined") return;
  const w = window as unknown as { __xcAssetVersions?: boolean };
  if (w.__xcAssetVersions) return;
  w.__xcAssetVersions = true;
  try {
    const setAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      return setAttr.call(this, name, URL_ATTRS.has(name) ? versioned(String(value)) : name === "style" ? (cssUrls(String(value)) as string) : value);
    };
    const setAttrNS = Element.prototype.setAttributeNS;
    Element.prototype.setAttributeNS = function (ns: string | null, name: string, value: string) {
      return setAttrNS.call(this, ns, name, URL_ATTRS.has(name) ? versioned(String(value)) : value);
    };
    const img = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    if (img?.set) {
      Object.defineProperty(HTMLImageElement.prototype, "src", { ...img, set(v: string) { img.set!.call(this, versioned(String(v))); } });
    }
    const setProp = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (name: string, value: string | null, prio?: string) {
      return setProp.call(this, name, cssUrls(value) as string | null, prio);
    };
    for (const k of STYLE_PROPS) {
      const d = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, k);
      if (d?.set && d.configurable) Object.defineProperty(CSSStyleDeclaration.prototype, k, { ...d, set(v: string) { d.set!.call(this, cssUrls(v)); } });
    }
  } catch {
    /* an odd browser: the plain addresses work as before */
  }
}
