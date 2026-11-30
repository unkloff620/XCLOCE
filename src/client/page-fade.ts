"use client";
/*
 * A smooth change of screens (the user 2026-11-30): the screen going away fades out while the new one fades in, instead
 * of a hard cut. The browser's View Transitions: every in-game navigation (a link, router.push / replace / back) runs
 * inside document.startViewTransition, which waits until the new screen has rendered (the path changed). Where the
 * browser has no View Transitions, or the player turned motion off, navigation is as before.
 */
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

type VT = (cb: () => Promise<void> | void) => { finished: Promise<void> };
const vtOf = (): VT | null => {
  if (typeof document === "undefined") return null;
  const d = document as Document & { startViewTransition?: VT };
  if (!d.startViewTransition) return null;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return null;
  if (document.documentElement.classList.contains("eco")) return null; // the battery saver: no animations
  return d.startViewTransition.bind(document);
};

/** waiters for the next path: resolved by the hook when the new screen is in */
let waiters: (() => void)[] = [];
/*
 * The old screen is held until the new one is WHOLE: its path is in and the route loader (route-loader.tsx, the class
 * «routing» on <html>) has shown it with its pictures — the fade went into an empty dark screen before (the user
 * 2026-12-01). A slow screen: after HOLD_MS the fade goes on and the route loader covers the rest as before.
 */
const HOLD_MS = 2500;
const nextPath = () => new Promise<void>((done) => {
  const from = window.location.pathname;
  const t0 = Date.now();
  let moved = false;
  waiters.push(() => { moved = true; });
  const check = () => {
    const routing = document.documentElement.classList.contains("routing");
    const there = moved || window.location.pathname !== from;
    if ((there && !routing) || Date.now() - t0 > HOLD_MS || (!there && Date.now() - t0 > 700)) return done();
    setTimeout(check, 30);
  };
  setTimeout(check, 30);
});

export function usePageFade() {
  const router = useRouter();
  const path = usePathname();
  const patched = useRef(false);
  // the new screen has rendered: the transition may take its picture
  useEffect(() => {
    const w = waiters;
    waiters = [];
    requestAnimationFrame(() => w.forEach((f) => f()));
  }, [path]);
  useEffect(() => {
    if (patched.current) return;
    patched.current = true;
    const r = router as unknown as Record<"push" | "replace" | "back", (...a: unknown[]) => void>;
    for (const k of ["push", "replace", "back"] as const) {
      const orig = r[k].bind(router);
      r[k] = (...a: unknown[]) => {
        const vt = vtOf();
        if (!vt) return orig(...a);
        // a push to the page we are on (only the query changes) needs no fade
        if (k !== "back" && typeof a[0] === "string" && a[0].split("?")[0] === window.location.pathname) return orig(...a);
        vt(() => { orig(...a); return nextPath(); });
      };
    }
    // the links: next/link navigates by itself (not through this router object) — the transition starts on the tap and
    // holds the old picture until the new path is in; the link's own handlers run as usual
    const click = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      const vt = vtOf();
      if (vt) vt(() => nextPath());
    };
    document.addEventListener("click", click, true);
  }, [router]);
}
