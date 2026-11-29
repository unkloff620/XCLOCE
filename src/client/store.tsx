"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, authenticate, type AuthResult, type GameState } from "./api.ts";
import { haptic, initTelegram } from "./telegram.ts";
import { initPhoneMode } from "./phone-mode.ts";
import { ACTION_SFX, sfx, unlockAudioOnGesture, yardSfx } from "./sound.ts";

type Toast = { id: number; text: ReactNode; kind: "ok" | "err" | "info" };
interface Game {
  state: GameState | null;
  auth: "loading" | "ok" | "login" | "error";
  authInfo: AuthResult | null;
  error: string | null;
  /** server time offset: Date.now() + skew ≈ server now */
  skew: number;
  refresh: () => Promise<void>;
  /** `quiet`: no sound of its own (a batch of actions that plays one sound at the end) */
  act: <T = unknown>(type: string, body?: Record<string, unknown>, ok?: string | ((r: T) => string | null), quiet?: boolean) => Promise<T | null>;
  busy: string | null;
  toast: (text: ReactNode, kind?: Toast["kind"]) => void;
  setState: (s: GameState) => void;
  retryAuth: () => void;
  /** a level just gained (full-screen celebration); null when there is none to show */
  levelUp: { from: number; to: number } | null;
  clearLevelUp: () => void;
}

const Ctx = createContext<Game | null>(null);
const NowCtx = createContext<number>(0);

export function useGame(): Game {
  const g = useContext(Ctx);
  if (!g) throw new Error("GameProvider missing");
  return g;
}
/** Current (server-aligned) time, ticking once a second. */
export function useNow(): number {
  return useContext(NowCtx);
}

export function GameProvider({ children }: { children: ReactNode }) {
  const [state, setStateRaw] = useState<GameState | null>(null);
  const [auth, setAuth] = useState<Game["auth"]>("loading");
  const [authInfo, setAuthInfo] = useState<AuthResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [skew, setSkew] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const tid = useRef(0);
  const [authTry, setAuthTry] = useState(0);
  const [levelUp, setLevelUp] = useState<{ from: number; to: number } | null>(null);
  const lastLevel = useRef<number | null>(null);

  const setState = useCallback((s: GameState) => {
    // a full wipe happened since this device last played: it forgets everything it kept (the tutorial seen, the chosen
    // tabs, the read news…) — the player starts over here too
    try {
      const w = String(s.wipeAt ?? 0);
      const had = localStorage.getItem("xc2_wipe");
      if (s.wipeAt && had !== w) {
        // the sign-in stays (this very state came with it)
        const keep = ["xc2_token", "xc2_guest"].map((k) => [k, localStorage.getItem(k)] as const);
        localStorage.clear();
        for (const [k, v] of keep) if (v !== null) localStorage.setItem(k, v);
        localStorage.setItem("xc2_wipe", w);
      }
      else if (had === null) localStorage.setItem("xc2_wipe", w);
    } catch { /* storage blocked */ }
    setStateRaw(s);
    setSkew(s.now - Date.now());
    // a level gained since the last state (not on the first load) → the celebration
    const prev = lastLevel.current;
    lastLevel.current = s.player.level;
    if (prev !== null && s.player.level > prev) setLevelUp((cur) => ({ from: cur?.from ?? prev, to: s.player.level }));
  }, []);
  const clearLevelUp = useCallback(() => setLevelUp(null), []);

  const toast = useCallback((text: ReactNode, kind: Toast["kind"] = "info") => {
    const id = ++tid.current;
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "err" ? 3600 : 2400);
  }, []);

  const refresh = useCallback(async () => {
    try {
      setState(await api.get<GameState>("/api/state"));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setAuth("login");
    }
  }, [setState]);

  const act = useCallback(
    async <T,>(type: string, body: Record<string, unknown> = {}, ok?: string | ((r: T) => string | null), quiet = false): Promise<T | null> => {
      setBusy(type);
      try {
        const r = await api.action<T>(type, body);
        // a yard find has its own sound; other actions their usual one
        const picked = type === "yard_pick" ? (r.result as { picked?: string } | null)?.picked : undefined;
        if (quiet) { /* the caller plays one sound for the batch */ }
        else if (picked) yardSfx(picked);
        else {
          const snd = ACTION_SFX[type];
          if (snd) sfx(snd);
        }
        // the hits come back without the full state (the server skips it): keep the one we have
        if (r.state) setState(r.state);
        const msg = typeof ok === "function" ? ok(r.result) : ok;
        if (msg) toast(msg, "ok");
        return r.result;
      } catch (e) {
        // the server turned down a too-quick hit: nothing to tell, the next tap goes through
        if ((e as { code?: string }).code === "too_fast") return null;
        haptic.err();
        sfx("error");
        toast(e instanceof Error ? e.message : "Ошибка", "err");
        return null;
      } finally {
        setBusy(null);
      }
    },
    [setState, toast],
  );

  // auth + first state
  useEffect(() => {
    initTelegram();
    initPhoneMode();
    unlockAudioOnGesture();
    let alive = true;
    (async () => {
      try {
        const a = await authenticate();
        if (!alive) return;
        setAuthInfo(a);
        if (!a.ok) return setAuth("login");
        setState(await api.get<GameState>("/api/state"));
        setAuth("ok");
      } catch (e) {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Не удалось подключиться");
        setAuth("error");
      }
    })();
    return () => {
      alive = false;
    };
  }, [authTry, setState]);

  // a soft click on every button and link (weapons and the slot lever have their own sounds)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.("button, a, [role=button]");
      if (!el || el.closest(".weapon, .slots-btn, [data-nosfx]") || (el as HTMLButtonElement).disabled) return;
      sfx("tap");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  // clock + background refresh (15 s while the tab is visible)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (auth !== "ok") return;
    // the load (the user 2026-11-25: thousands online): the full state every 30 s while the player is doing something,
    // every 90 s when he only looks (no tap for a minute); every action brings a fresh state anyway
    let lastPoll = Date.now(), lastTouch = Date.now();
    const touch = () => { lastTouch = Date.now(); };
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      const every = now - lastTouch < 60_000 ? 30_000 : 90_000;
      if (now - lastPoll >= every) { lastPoll = now; void refresh(); }
    }, 5_000);
    const onVis = () => { if (document.visibilityState === "visible") { lastPoll = Date.now(); touch(); void refresh(); } };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointerdown", touch, { passive: true });
    window.addEventListener("keydown", touch);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
    };
  }, [auth, refresh]);

  const value = useMemo<Game>(
    () => ({ state, auth, authInfo, error, skew, refresh, act, busy, toast, setState, retryAuth: () => setAuthTry((n) => n + 1), levelUp, clearLevelUp }),
    [state, auth, authInfo, error, skew, refresh, act, busy, toast, setState, levelUp, clearLevelUp],
  );
  return (
    <Ctx.Provider value={value}>
      <NowCtx.Provider value={now + skew}>
        {children}
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
          ))}
        </div>
      </NowCtx.Provider>
    </Ctx.Provider>
  );
}

/** Energy shown between server polls: regen is replayed locally from the last state. */
export function liveEnergy(s: GameState, now: number): { energy: number; nextIn: number } {
  const p = s.player;
  if (p.energy >= p.energyMax || p.energyNextIn <= 0) return { energy: p.energy, nextIn: 0 };
  const passed = now - s.now;
  if (passed < p.energyNextIn) return { energy: p.energy, nextIn: p.energyNextIn - passed };
  const extra = 1 + Math.floor((passed - p.energyNextIn) / p.energyPeriodMs);
  const e = Math.min(p.energyMax, p.energy + extra);
  if (e >= p.energyMax) return { energy: e, nextIn: 0 };
  return { energy: e, nextIn: p.energyPeriodMs - ((passed - p.energyNextIn) % p.energyPeriodMs) };
}

/** There is something to spend energy on right now (a task step is affordable) or a location reward waits. */
export function tasksReady(s: GameState | null, now: number): boolean {
  if (!s?.tasks) return false;
  if (s.tasks.claimable) return true;
  return s.tasks.minEnergy !== null && liveEnergy(s, now).energy >= s.tasks.minEnergy;
}

export function invQty(s: GameState | null, id: string): number {
  return s?.inventory.find((i) => i.id === id)?.qty ?? 0;
}
