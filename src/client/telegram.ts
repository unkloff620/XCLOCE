"use client";
/* Thin wrapper over window.Telegram.WebApp (present only inside Telegram). */

interface TgWebApp {
  initData: string;
  initDataUnsafe?: { start_param?: string };
  ready(): void;
  expand(): void;
  disableVerticalSwipes?(): void;
  /** Bot API 8.0+: the Mini App over the whole screen, Telegram's own bar hidden (its buttons float on top) */
  requestFullscreen?(): void;
  exitFullscreen?(): void;
  isFullscreen?: boolean;
  onEvent?(e: string, f: () => void): void;
  offEvent?(e: string, f: () => void): void;
  isVersionAtLeast?(v: string): boolean;
  platform?: string;
  setHeaderColor?(c: string): void;
  setBackgroundColor?(c: string): void;
  HapticFeedback?: { impactOccurred(s: "light" | "medium" | "heavy" | "rigid" | "soft"): void; notificationOccurred(t: "error" | "success" | "warning"): void };
  requestWriteAccess?(cb?: (granted: boolean) => void): void;
  /** Bot API 6.1+: a payment (Telegram Stars) over the Mini App; the status: paid / cancelled / failed / pending */
  openInvoice?(url: string, cb?: (status: "paid" | "cancelled" | "failed" | "pending") => void): void;
  /** a t.me link inside Telegram; since Bot API 7.0 the Mini App stays open (a plain link closes it) */
  openTelegramLink?(url: string): void;
  BackButton?: { show(): void; hide(): void; onClick(f: () => void): void; offClick(f: () => void): void };
}

/** opens a t.me link (a chat with a player): inside Telegram through the Mini App's own call, so the game is not closed */
export function openTgLink(url: string): boolean {
  const w = tg();
  if (!w?.openTelegramLink) return false;
  w.openTelegramLink(url);
  return true;
}

export function tg(): TgWebApp | null {
  if (typeof window === "undefined") return null;
  const w = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
  return w && w.initData ? w : null;
}

/** The Mini App was opened for the admin panel (startapp=admin) or to confirm a browser sign-in (startapp=al_<code>). */
export function openedForAdmin(): boolean {
  const p = tg()?.initDataUnsafe?.start_param ?? "";
  return p === "admin" || p.startsWith("al_");
}

export function initTelegram() {
  const w = tg();
  if (!w) return;
  try {
    w.ready();
    w.expand();
    w.disableVerticalSwipes?.();
    // on a phone the game opens over the whole screen; Telegram's close and menu buttons stay on top, and
    // telegram-web-app.js gives their height as --tg-content-safe-area-inset-top (globals.css adds it to --safe-t).
    // Not on a computer: there fullscreen would take the whole monitor.
    if ((w.platform === "ios" || w.platform === "android") && w.isVersionAtLeast?.("8.0") && !w.isFullscreen) w.requestFullscreen?.();
    w.setHeaderColor?.("#0c0e1c");
    w.setBackgroundColor?.("#0c0e1c");
  } catch {
    /* older clients */
  }
}

/*
 * The vibrations follow the player's own touches: one with no touch in the last few seconds is dropped (the user
 * 2026-11-29: «тык-тык-тык» without stop, on every screen) — and the first such one is reported once to the server's log
 * (/api/client-log) with where it came from, to find the cause.
 */
let lastTouch = 0;
let reported = false;
if (typeof window !== "undefined") {
  const mark = () => { lastTouch = Date.now(); };
  window.addEventListener("pointerdown", mark, { capture: true, passive: true });
  window.addEventListener("keydown", mark, { capture: true, passive: true });
}
const TOUCH_MS = 4000;
function feel(kind: string, f: (h: NonNullable<TgWebApp["HapticFeedback"]>) => void) {
  const h = tg()?.HapticFeedback;
  if (!h) return;
  if (Date.now() - lastTouch > TOUCH_MS) {
    if (!reported) {
      reported = true;
      const detail = `${location.pathname} ${kind} ${(new Error().stack ?? "").split("\n").slice(2, 9).join(" | ")}`;
      void fetch("/api/client-log", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "haptic-untouched", detail }) }).catch(() => {});
    }
    return;
  }
  f(h);
}

export const haptic = {
  tap: () => feel("tap", (h) => h.impactOccurred("light")),
  hit: () => feel("hit", (h) => h.impactOccurred("medium")),
  ok: () => feel("ok", (h) => h.notificationOccurred("success")),
  err: () => feel("err", (h) => h.notificationOccurred("error")),
  heavy: () => feel("heavy", (h) => h.impactOccurred("heavy")),
  /** a rolling triple thump for big moments (level up, chest) */
  big: () => feel("big", (h) => {
    h.notificationOccurred("success");
    setTimeout(() => h.impactOccurred("heavy"), 180);
    setTimeout(() => h.impactOccurred("medium"), 360);
  }),
};

/** Shows Telegram's back button while `on`; returns a cleanup. */
export function telegramBack(on: boolean, go: () => void) {
  const b = tg()?.BackButton;
  if (!b) return () => undefined;
  if (on) {
    b.show();
    b.onClick(go);
  } else b.hide();
  return () => {
    b.offClick(go);
  };
}

/** Asks Telegram to let the bot write to the player (for reminders). Resolves false outside Telegram or on refusal. */
export function requestWriteAccess(): Promise<boolean> {
  const w = tg();
  if (!w?.requestWriteAccess) return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      w.requestWriteAccess!((granted) => resolve(!!granted));
    } catch {
      resolve(false);
    }
  });
}
