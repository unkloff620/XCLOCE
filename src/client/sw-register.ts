/*
 * Puts the game's picture store (public/sw.js) on the phone, after the game has shown.
 * TO TURN IT OFF: SW_ON = false — on the next visit every player's store is removed (and OFF = true in public/sw.js
 * for the phones that open the game less often: the store removes itself then too).
 */
export const SW_ON = true;

export function registerArtStore() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return; // e.g. Telegram on iPhone: the browser's own cache only
  if (!SW_ON) {
    void navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => void r.unregister())).catch(() => {});
    if (typeof caches !== "undefined") void caches.keys().then((ks) => ks.filter((k) => k.startsWith("xc-art")).forEach((k) => void caches.delete(k))).catch(() => {});
    return;
  }
  void navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}
