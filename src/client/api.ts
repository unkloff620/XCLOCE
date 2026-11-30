"use client";
import { APP_VERSION } from "../version.ts";
import { tg } from "./telegram.ts";
import type { Currency } from "../content/currencies.ts";
import type { Reward } from "../content/rewards.ts";
import type { Look } from "../content/home.ts";
import type { WeaponTalents } from "../content/talents.ts";

/* ---------- types of what the server sends (kept loose on purpose: the server is the source of truth) ---------- */
export interface Granted {
  xp: number;
  currencies: Partial<Record<Currency, number>>;
  items: { id: string; qty: number; lost?: number }[];
  energy: number;
  /** achievement points (the sun) */
  achPoints?: number;
  levelUp?: { from: number; to: number };
  /** things a boss drop opened in the shop (to be bought there) */
  unlocks?: string[];
  /** «Взлом»: the box this win dropped, or "full" — the cells were all taken */
  heistBox?: string;
}
export interface GameState {
  now: number;
  player: {
    id: number; name: string; username: string | null; photo: string | null; telegram: boolean;
    xp: number; level: number; levelXp: number; levelNeed: number;
    energy: number; energyMax: number; energyNextIn: number; energyPeriodMs: number;
    talents: number;
    talentDamage: number;
    /** «Автопрокачка»: free talents go into the next stop by themselves */
    talentAuto?: boolean;
    /** the fight's six weapon cells: a weapon and how many of it a tap uses */
    fightSlots?: ({ w: string; n: number } | null)[];
    /** the clan's boost (the 1st place of «Сходняк»): weapon null — still to pick */
    boost?: { weapon: string | null; until: number | null; on: boolean; pct: number } | null;
    /** «Заначка»: the level-3 craft things' timed boost — damage per weapon, on till `until`, again from `readyAt` */
    stashBoost?: { dmg: Record<string, number>; until: number; readyAt: number; on: boolean; hours: number };
    acid?: { have: boolean; armed: boolean; armedUntil: number; readyAt: number; mult: number; hours: number };
  };
  weaponTalents: WeaponTalents;
  wallet: Record<Currency, number>;
  inventory: { id: string; qty: number }[];
  cooldowns: Record<string, number>;
  look: { equipped: Record<string, string>; room: string; body: Look };
  home: { levels: Record<string, number>; pieces?: Record<string, number>; rooms: string[]; bonus: { critChance: number; critDamage: number; damage: number; energyMax?: number; fistDamage?: number }; decor: Record<string, number>; trophies: string[] };
  helpSeen: string[];
  /** things a boss drop opened in the shop */
  unlocks?: string[];
  yard: { count: number; max: number; nextAt: number | null };
  /** cheapest task step left in an open location; claimable = a location reward is waiting */
  tasks: { minEnergy: number | null; claimable: boolean };
  fight: { id: number; bossId: string; hp: number; hpMax: number; endsAt: number; myDamage: number; solo?: boolean; mode?: "pacan" | "blat" | "avtor" } | null;
  pending: { fightId: number; bossId: string; status: string }[];
  clan: { id: number; name: string; tag: string; emblem: string; color: string } | null;
  /** my request to join a clan; waiting — requests to my clan (I am its leader) */
  clanRequests: { mine: { clanId: number; name: string; tag: string } | null; waiting: number; /** unread clan chat messages */ chat?: number };
  daily: { available: boolean; day: number; streak: number; cycle: number; nextAt: number | null; rewards: Reward[]; bonus?: { at: number; reward: Reward } };
  quests: {
    list: { id: string; progress: number; target: number; done: boolean; claimed: boolean }[];
    chest: { ready: boolean; opened: boolean; reward: Granted | null };
    claimable: boolean;
    resetAt: number;
  };
  /** «Календарь» (content/monthly.ts): null — the daily quests are on instead */
  monthly: {
    month: string; firstDow: number; days: number; today: number; progress: number;
    closed: Record<string, "done" | "bought">; closedN: number;
    tiers: { id: string; need: number; ready: boolean; got: Granted | null }[];
    skipPrice: number; resetAt: number; claimable: boolean; todayOpen: boolean;
  } | null;
  /** Telegram reminders: on — the player's switch; blocked — the bot may not write to them yet */
  notify: { on: boolean; blocked: boolean; available: boolean };
  /** weekly rating prizes waiting to be collected */
  prizes: { id: number; title: string; reward: Reward }[];
  /** badges reached but not collected */
  achievementsReady: number;
  /** the reached, not collected achievements (a notice pops up for each new one) */
  achievementsReadyIds?: string[];
  /** «Ящик ништяков» in the shop: one per 5 achievement points earned (the points stay) */
  achBox?: { points: number; opened: number; ready: number; progress: number; cost: number; thingMiss?: number | null; thingPity?: number };
  /** the 777 machine: spins left this hour, and its own level (content/slots.ts slotLevel) */
  slots: { left: number; max: number; nextAt: number | null; xp: number; level: number; into: number; need: number };
  events?: import("../content/events.ts").GameEventView[];
  pigeons?: number[];
  exchangeSchedule?: import("../content/currencies.ts").ExchangeSchedule;
  /** event bosses in the game now (admin panel) */
  eventBosses?: string[];
  openBosses?: string[];
  /** yard mini games: free games left today, the price after that, the hand / game in progress */
  /** upgraded things from the upgrader: each one its own unit with its own price */
  upgraded: { uid: number; itemId: string; value: number }[];
  /** «Крафт»: the stash cells, an item id or null */
  craftBoxes?: (string | null)[];
  /** saved layouts of the stash (systems/craft.ts) */
  craftPresets?: { id: number; name: string; boxes: (string | null)[] }[];
  /** «Крафт»: how many cells are opened (bought) */
  craftBoxesOpen?: number;
  /** «Новичок»: the newcomer's chain (null — over): when it ends, each task's progress and whether it is claimed */
  newbie?: { endsAt: number; tasks: { id: string; have: number; n: number; claimed: boolean }[]; chest: boolean } | null;
  /** «Тося» is here (null — not): his visit, the pies he brought this player, the ones taken (bits), the next price ($) */
  tosya?: { visit: string; look?: string; endsAt: number; pies: number; taken: number; next: number | null } | null;
  /** «Взлом» (content/heist.ts): null while the event is off and the cells are empty */
  /** «Колесо удачи» in the back yard */
  fortune?: { on: boolean };
  /** «Барыга на газели»: the weekend van (content/van.ts) */
  van?: { open: boolean; until: number; visit: string; takes: Currency; rates: Record<"RUB" | "TOKEN", number>; taken: string[] };
  /** «Ходки» of the clans */
  raids?: { on: boolean };
  /** my fight for a building in «Ходки» going on now */
  raidFight?: { yard: string; building: string } | null;
  heist?: { on: boolean; endsAt: number | null; slots: number; lockMs: number; rush: number; rushGold: number; auto: number; boxes: { slot: number; kind: "bronze" | "silver" | "gold" | "diamond"; locks: number; done: number; pickEnds: number | null; boss: string | null; rushed?: number; goldPaid?: number; auto?: boolean }[] } | null;
  /** today's automation toggles (systems/autos.ts): the zone spending the energy, the mode per boss */
  autos?: { zone: string | null; bosses: Record<string, string> };
  /** the dealer in the garage: today's parts on sale */
  dealer?: { id: string; price: number; left: number }[];
  /** the talk with the dealer at the exchange machine */
  dealerTalk?: { talked: boolean; bonus: number; until: number | null };
  /** upgrader spins: free ones left today, then each costs `price` */
  upgradeSpins?: { freeLeft: number; freePerDay: number; price: { currency: Currency; amount: number } };
  /** poker: hands left today, the price, the poker experience and level (to: null at the top level) */
  poker?: PokerInfo;
  /** flat damage per weapon from the complete boss sets */
  setBonus?: Record<string, number>;
  /** my clan's boss of the week (clan-boss.tsx); null without a clan */
  clanBoss?: import("./clan-boss.tsx").ClanBossInfo | null;
  duels?: DuelView[];
  /** invitations to a blackjack table waiting for me */
  bjInvites?: number;
  /** who calls me to his blackjack table */
  bjInviteList?: { id: number; tableId: number; from: string; fromId: number; photo: string | null }[];
  /** how many times each set of stashes was collected (by set number) */
  stashSets: Record<number, number>;
  /** нычки I ask other players for, and who sent me what lately */
  stashWish?: string[];
  /** «Общак»: the level, today's collecting and the needle's damage left */
  /** the last full wipe (admin «Вайп»): a device that kept things from before forgets them */
  wipeAt?: number;
  /** «Поддержка»: the admin's answers not read yet (client/guide.tsx) */
  supportUnread?: number;
  obshak?: { level: import("../content/obshak.ts").ObshakLevel | null; until: number | null; ready: boolean; pool: number; nextAt: number };
  /** «Баул» (content/baul.ts, server/systems/baul.ts) */
  baul?: import("../server/systems/baul.ts").BaulView;
  /** «Строительный ящик»: the discount on the next spin (server/systems/craft.ts) */
  toolboxDisc?: { pct: number; until: number } | null;
  stashGifts?: { id: number; fromId: number; from: string; itemId: string; qty?: number; at: number }[];
  /** messages from other players (a spit, a fist fight), the newest first */
  notes?: { id: number; kind: string; fromId: number | null; from: string; meta: Record<string, unknown>; at: number; unread: boolean }[];
  /** gifts waiting in «Сообщения» to be accepted */
  /** friend requests waiting for me (systems/friends.ts): who, how many talents and achievements he has */
  friendRequests?: { id: number; name: string; photo: string | null; frame: string | null; at: number; talents: number; achievements: number }[];
  stashInbox?: { id: number; fromId: number; from: string; itemId: string; qty?: number; at: number }[];
  games: { zonk: ZonkInfo };
  rename: { price: { currency: Currency; amount: number }; nextAt: number | null; min: number; max: number };
  /** inventory sale prices in RUB */
  sell: Record<string, number>;
}
export interface BjCardV { r: number; s: number; n: number }
export interface BjHandV { cards: BjCardV[]; bet: number; doubled?: boolean; split?: boolean; done: boolean; outcome?: "blackjack" | "win" | "push" | "lose"; pay?: number; value: number; title: string | null }
export interface BjSeatV {
  pid: number; name: string; me: boolean; bet: number; pp: number; t3: number; free: boolean; ready: boolean; left: boolean;
  side: { pp: string | null; t3: string | null; pay: number } | null; won: number | null; staked: number | null; hands: BjHandV[];
  /** insurance against the dealer's ace: absent — not offered, null — not answered yet, 0 — no, > 0 — the amount */
  ins?: number | null; insPay: number | null;
}
export interface BjTableV {
  id: number; hostId: number; phase: "betting" | "insurance" | "playing"; round: number; settled: boolean; deadline: number | null; clearAt: number | null; turn: { seat: number; hand: number } | null;
  dealer: BjCardV[]; dealerHidden: { n: number } | null; dealerValue: number; seats: (BjSeatV | null)[];
}
export interface BjView {
  table: BjTableV | null; seat: number | null; invites: { id: number; tableId: number; from: string }[];
  free: { left: number; perDay: number; bet: number }; clan: { id: number; name: string; busy: boolean; invited: boolean }[];
  moves?: { hit: boolean; stand: boolean; double: boolean; split: boolean }; now?: number;
}
export interface ZonkInfo {
  freeLeft: number; freePerDay: number; price: { currency: Currency; amount: number };
  levels: import("../content/games.ts").ZonkLevelDef[]; bankMin: number;
  /** zonk experience and level (100 xp a level) */
  xp: number; level: number; from: number; to: number;
  /** the best game of the day (all levels); yesterday's while nobody has played today */
  record: { points: number; playerId: number; name: string; photo: string | null; day: "today" | "yesterday" } | null;
  active: GameView | null;
}
export interface PokerDraw { id: number; cards: { r: number; s: number }[]; swapsLeft: number; swapped: number[]; hand: import("../content/games.ts").PokerHand; used: number[] }
export interface PokerInfo { left: number; played?: number; free?: number; freePerDay?: number; perDay: number; price: { currency: Currency; amount: number }; chips?: number; xp: number; level: number; from: number; to: number | null; cheats?: number; active?: PokerDraw | null; resets?: number; resetsMax?: number; resetPrice?: { currency: Currency; amount: number }; stickers?: number; owned?: { keys: boolean; raven: boolean } }
export interface PokerPlay {
  kind: "poker"; phase: "draw" | "done"; cards: { r: number; s: number }[]; hand: import("../content/games.ts").PokerHand; used: number[];
  swapsLeft: number; swapped: number[];
  title?: string; reward?: Granted | null; gainedXp?: number; levelUp?: boolean; poker: PokerInfo;
}
export interface GameResult { outcome: string; title: string; reward: Granted | null; points?: number; won?: boolean; xp?: number }
export interface GameView {
  id: number; kind: "zonk"; paid: boolean; status: "active" | "done"; result: GameResult | null;
  /** zonk */
  roll?: number[]; turn?: number; left?: number; history?: { kept: number[]; points: number }[];
  round?: number; rounds?: number; total?: number; last?: { points: number; zonk: boolean; roll?: number[] } | null; scores?: { points: number; zonk: boolean }[];
  level?: number; target?: number;
  /** a zonk duel's game (the duel id) */
  duel?: number | null;
  /** the target reached (the prize is paid at the end if still at the target): the choice is asked; «Продолжить» chosen */
  reached?: boolean; ask?: boolean; cont?: boolean; prize?: { reward: Granted | null; xp: number } | null;
  /** hints bought for this game (hintsPaid) and switched on (hints) */
  hints?: boolean; hintsPaid?: boolean;
}
/** a zonk duel of mine (server: systems/duels.ts) */
export interface DuelView {
  id: number; status: "open" | "playing" | "done" | "declined" | "cancelled" | "expired"; stake: number; mine: boolean;
  rival: { id: number; name: string; photo: string | null }; myPoints: number | null; rivalPoints: number | null; rivalDone: boolean;
  started: boolean; won: boolean | null; pot: number;
  /** the points of each attempt (a zonk counts 0); the rival's are seen while he plays */
  myRounds: number[]; rivalRounds: number[]; rivalPlaying: boolean;
  /** an open call goes away by itself at this moment */
  expiresAt: number | null;
}
export interface Hit { seq: number; playerId: number; name: string; weapon: string; damage: number; phrase: number; at: number; crit?: boolean; count?: number }
export interface FightView {
  fightId: number; bossId: string; hp: number; hpMax: number; status: "active" | "won" | "lost";
  startedAt: number; endsAt: number; fled?: boolean; myDamage: number; myHits: number; killer: string | null; killerIsMe: boolean;
  reward: Granted | null; claimed: boolean; lastSeq: number; hits: Hit[];
  top: { playerId: number; name: string; damage: number; hits: number }[]; fightingNow: number;
  /** the fight mode (content/medals.ts) */
  mode?: "pacan" | "blat" | "avtor";
  /** «Комбо» of this fight (content/combo.ts), when one was picked */
  combo?: import("./screens/combo.tsx").ComboState | null;
  /** «Соло»: only my own hits take this fight's HP */
  solo?: boolean;
}
export interface Tray { id: string; qty: number; readyAt: number | null }

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const TOKEN_KEY = "xc2_token";
const GUEST_KEY = "xc2_guest";
let token: string | null = null;

function store(k: string, v?: string | null): string | null {
  try {
    if (v === undefined) return localStorage.getItem(k);
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* storage can be blocked */
  }
  return null;
}

/** a newer release is out: the page stops sending anything and asks for a reload (src/client/update.tsx) */
export const UPDATE_EVENT = "xc-update";
let outdated = false;
export const isOutdated = () => outdated;
/** reload into the new release: a fresh address, so Telegram's webview does not serve the old page from its cache */
export function reloadFresh() {
  const u = new URL(window.location.href);
  u.searchParams.set("v", String(Date.now()));
  window.location.replace(u.toString());
}
export function checkVersion(v: string | null) {
  if (outdated || !v || v === "dev" || APP_VERSION === "dev" || v === APP_VERSION) return;
  outdated = true;
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

/** «Технические работы»: the server closed the game for players (the admin checks a release) — src/client/maintenance.tsx */
export const MAINT_EVENT = "xc-maint";
let maintText: string | null = null;
export const maintenanceText = () => maintText;

async function raw<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (outdated) throw new ApiError("update", "Вышло обновление — обнови страницу", 409);
  const r = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-app-version": APP_VERSION, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) },
    cache: "no-store",
  });
  checkVersion(r.headers.get("x-app-version"));
  const j = (await r.json().catch(() => ({}))) as { error?: { code: string; message: string } };
  if (!r.ok && j.error?.code === "maintenance") {
    maintText = j.error.message;
    window.dispatchEvent(new Event(MAINT_EVENT));
  }
  if (!r.ok) throw new ApiError(j.error?.code ?? "http", j.error?.message ?? `Ошибка ${r.status}`, r.status);
  return j as T;
}

export type AuthResult = { ok: true; mode: string } | { ok: false; needLogin: true; bot: string | null };

/** Telegram Mini App → initData; desktop browser in production → Telegram Login Widget; elsewhere → guest. */
export async function authenticate(): Promise<AuthResult> {
  const w = tg();
  if (w) {
    const r = await raw<{ token: string; mode: string }>("/api/auth", { method: "POST", body: JSON.stringify({ initData: w.initData }) });
    token = r.token;
    store(TOKEN_KEY, r.token);
    return { ok: true, mode: r.mode };
  }
  const saved = store(TOKEN_KEY);
  if (saved) {
    token = saved;
    try {
      await raw("/api/state");
      return { ok: true, mode: "saved" };
    } catch (e) {
      // closed for works: the session is fine — keep it for when the game opens again
      if ((e as ApiError).code === "maintenance") throw e;
      token = null;
      store(TOKEN_KEY, null);
    }
  }
  const cfg = await raw<{ guest: boolean; bot: string | null }>("/api/config");
  if (!cfg.guest) return { ok: false, needLogin: true, bot: cfg.bot };
  let gid = store(GUEST_KEY);
  if (!gid) {
    gid = crypto.randomUUID();
    store(GUEST_KEY, gid);
  }
  const r = await raw<{ token: string; mode: string }>("/api/auth", { method: "POST", body: JSON.stringify({ guestId: gid }) });
  token = r.token;
  store(TOKEN_KEY, r.token);
  return { ok: true, mode: r.mode };
}

export async function loginWidget(data: Record<string, unknown>) {
  const r = await raw<{ token: string }>("/api/auth", { method: "POST", body: JSON.stringify({ widget: data }) });
  token = r.token;
  store(TOKEN_KEY, r.token);
}

/** window event fired after each successful action, detail = the action type */
export const ACTION_EVENT = "xc-action";
export const api = {
  get: <T>(path: string) => raw<T>(path),
  post: <T>(path: string, body: Record<string, unknown>) => raw<T>(path, { method: "POST", body: JSON.stringify(body) }),
  /** an action that must reach the server even while the page closes (keepalive): leaving the blackjack table */
  actionKeepalive: (type: string, body: Record<string, unknown> = {}) => {
    try {
      void fetch("/api/action", {
        method: "POST", keepalive: true, cache: "no-store", body: JSON.stringify({ type, ...body }),
        headers: { "content-type": "application/json", "x-app-version": APP_VERSION, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      }).catch(() => undefined);
    } catch { /* the page is going away anyway */ }
  },
  action: async <T>(type: string, body: Record<string, unknown> = {}) => {
    const r = await raw<{ result: T; state: GameState }>("/api/action", { method: "POST", body: JSON.stringify({ type, ...body }) });
    // every action that went through is announced (the newcomer's first steps listen for theirs)
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(ACTION_EVENT, { detail: type }));
    return r;
  },
};
