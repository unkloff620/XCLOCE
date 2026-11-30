import { GameError, type Queryable } from "./db.ts";
import type { Config } from "./config.ts";
import { CURRENCIES, CURRENCY_DEFS, floorTo, isCurrency, type Currency } from "../content/currencies.ts";
import { itemById } from "../content/items.ts";
import { levelFromXp } from "../content/levels.ts";
import type { Reward } from "../content/rewards.ts";

/** Everything a game action needs. `now` and `rng` are injectable so tests control time and luck. */
export interface Ctx {
  q: Queryable;
  pid: number;
  now: number;
  cfg: Config;
  rng: () => number;
}

export interface PlayerRow {
  id: number;
  /** the dealer talk: the Moscow day of the last one */
  dealer_talk_day?: string | null;
  /** extra energy limit from the rooms */
  energy_bonus?: number;
  talent_energy?: number;
  telegram_id: number | null;
  username: string | null;
  display_name: string;
  photo_url: string | null;
  xp: number;
  energy: number;
  energy_at: Date;
  clan_id: number | null;
  created_at: Date;
  last_seen_at: Date;
  active_days: number;
  banned_at?: Date | null;
  ban_reason?: string | null;
}

/** Moscow calendar day (daily limits reset at 00:00 MSK). */
export function moscowDay(now: number): string {
  return new Date(now + 3 * 3600_000).toISOString().slice(0, 10);
}
export function nextMoscowMidnight(now: number): number {
  const d = moscowDay(now);
  return Date.parse(d + "T00:00:00Z") + 24 * 3600_000 - 3 * 3600_000;
}

/** Monday 00:00 MSK of the week `now` is in (ms), and its key "YYYY-MM-DD" (the Monday's date). */
export function weekStart(now: number): number {
  const msk = new Date(now + 3 * 3600_000);
  const dow = (msk.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() - dow) - 3 * 3600_000;
}
export const weekKey = (now: number) => moscowDay(weekStart(now));
export const nextWeekAt = (now: number) => weekStart(now) + 7 * 24 * 3600_000;

// ---------------- energy ----------------
/** Current energy from the stored value. Above the regular maximum nothing regenerates and nothing is cut. */
export function energyNow(stored: number, at: number, now: number, cfg: Config["energy"]): { energy: number; at: number; nextIn: number } {
  const period = cfg.regenMin * 60_000;
  if (stored >= cfg.max) return { energy: stored, at: now, nextIn: 0 };
  const ticks = Math.max(0, Math.floor((now - at) / period));
  const energy = Math.min(cfg.max, stored + ticks);
  if (energy >= cfg.max) return { energy, at: now, nextIn: 0 };
  const at2 = at + ticks * period;
  return { energy, at: at2, nextIn: period - (now - at2) };
}

/** The energy limit of this player: the game's plus what the rooms give (players.energy_bonus) and the talents (talent_energy). */
export function energyCfgOf(cfg: Ctx["cfg"], p: { energy_bonus?: number | null; talent_energy?: number | null }) {
  return { ...cfg.energy, max: cfg.energy.max + Number(p.energy_bonus ?? 0) + Number(p.talent_energy ?? 0) };
}

/** Locks the player row for this transaction and applies pending energy regeneration. */
export async function lockPlayer(ctx: Ctx): Promise<PlayerRow & { energyNow: number; nextEnergyIn: number }> {
  const [p] = await ctx.q.query<PlayerRow>("SELECT * FROM players WHERE id=$1 FOR NO KEY UPDATE", [ctx.pid]);
  if (!p) throw new GameError("no_player", "Игрок не найден", 404);
  const ec = energyCfgOf(ctx.cfg, p);
  const e = energyNow(p.energy, new Date(p.energy_at).getTime(), ctx.now, ec);
  // Only regeneration below the maximum changes the stored row.
  if (p.energy < ec.max && (e.energy !== p.energy || e.at !== new Date(p.energy_at).getTime())) {
    await ctx.q.query("UPDATE players SET energy=$2, energy_at=$3 WHERE id=$1", [ctx.pid, e.energy, new Date(e.at)]);
    p.energy = e.energy;
    p.energy_at = new Date(e.at);
  }
  return { ...p, energyNow: e.energy, nextEnergyIn: e.nextIn };
}

export async function spendEnergy(ctx: Ctx, amount: number): Promise<number> {
  const p = await lockPlayer(ctx);
  if (p.energyNow < amount) throw new GameError("no_energy", `Не хватает энергии: нужно ${amount}, есть ${p.energyNow}`);
  const left = p.energyNow - amount;
  // Dropping from the maximum (or above it) below it starts the regen clock now.
  const at = p.energyNow >= energyCfgOf(ctx.cfg, p).max ? new Date(ctx.now) : p.energy_at;
  await ctx.q.query("UPDATE players SET energy=$2, energy_at=$3 WHERE id=$1", [ctx.pid, left, at]);
  await ledger(ctx, "energy", "energy", -amount, "spend");
  return left;
}

export async function addEnergy(ctx: Ctx, amount: number, reason: string): Promise<number> {
  const p = await lockPlayer(ctx);
  // never above the limit (energy already above it from before stays, but does not grow)
  const max = energyCfgOf(ctx.cfg, p).max;
  const total = Math.max(p.energyNow, Math.min(p.energyNow + amount, max));
  amount = total - p.energyNow;
  // Below the maximum the regen clock keeps running; at or above it, regen simply pauses.
  await ctx.q.query("UPDATE players SET energy=$2, energy_at=$3 WHERE id=$1", [ctx.pid, total, p.energyNow >= energyCfgOf(ctx.cfg, p).max ? new Date(ctx.now) : p.energy_at]);
  await ledger(ctx, "energy", "energy", amount, reason);
  return total;
}

// ---------------- «за сутки»: what a player gained, by the hour (the profile sums the last 24) ----------------
export async function gain(ctx: Pick<Ctx, "q" | "pid" | "now">, key: string, amount: number, pid = ctx.pid) {
  if (!amount || !Number.isFinite(amount)) return;
  const hour = new Date(Math.floor(ctx.now / 3_600_000) * 3_600_000);
  await ctx.q.query(
    "INSERT INTO player_gains (player_id, hour, key, amount) VALUES ($1,$2,$3,$4) ON CONFLICT (player_id, hour, key) DO UPDATE SET amount = player_gains.amount + EXCLUDED.amount",
    [pid, hour, key, Math.trunc(amount)],
  );
  // the old hours go now and then
  if (Math.random() < 0.02) await ctx.q.query("DELETE FROM player_gains WHERE player_id=$1 AND hour < $2", [pid, new Date(hour.getTime() - 48 * 3_600_000)]);
}
export async function gainsDay(q: Queryable, pid: number, now: number): Promise<Record<string, number>> {
  const from = new Date(Math.floor(now / 3_600_000) * 3_600_000 - 23 * 3_600_000);
  const rows = await q.query<{ key: string; n: number }>("SELECT key, SUM(amount)::bigint AS n FROM player_gains WHERE player_id=$1 AND hour >= $2 GROUP BY key", [pid, from]);
  return Object.fromEntries(rows.map((r) => [r.key, Number(r.n)]));
}

// ---------------- wallets ----------------
export async function balances(q: Queryable, pid: number): Promise<Record<Currency, number>> {
  const rows = await q.query<{ currency: Currency; amount: number }>("SELECT currency, amount FROM wallets WHERE player_id=$1", [pid]);
  const out = Object.fromEntries(CURRENCIES.map((c) => [c, 0])) as Record<Currency, number>;
  for (const r of rows) out[r.currency] = Number(r.amount);
  return out;
}

export async function addMoney(ctx: Ctx, c: Currency, amount: number, reason: string) {
  if (!isCurrency(c)) throw new GameError("bad_currency", "Неизвестная валюта");
  const v = floorTo(c, amount);
  if (v <= 0) return 0;
  await ctx.q.query(
    "INSERT INTO wallets (player_id, currency, amount) VALUES ($1,$2,$3) ON CONFLICT (player_id, currency) DO UPDATE SET amount = wallets.amount + EXCLUDED.amount",
    [ctx.pid, c, v],
  );
  await ledger(ctx, "currency", c, v, reason);
  for (const h of moneyHooks) await h(ctx, c, v, reason);
  return v;
}
/** what else listens to the money coming in (systems/shodnyak.ts: roubles earned for its tasks); registered at import */
export const moneyHooks: ((ctx: Ctx, c: Currency, amount: number, reason: string) => Promise<void>)[] = [];

export async function takeMoney(ctx: Ctx, c: Currency, amount: number, reason: string) {
  // whole units only: a fractional charge is rounded up (never takes less than asked)
  const k = 10 ** (CURRENCY_DEFS[c]?.decimals ?? 0);
  const v = Math.ceil(Math.round(amount * 1e8) / 1e8 * k - 1e-9) / k;
  if (!(v > 0)) throw new GameError("bad_amount", "Некорректная сумма");
  const r = await ctx.q.query("UPDATE wallets SET amount = amount - $3 WHERE player_id=$1 AND currency=$2 AND amount >= $3 RETURNING amount", [ctx.pid, c, v]);
  if (!r.length) throw new GameError("no_money", `Не хватает: ${CURRENCY_DEFS[c]?.name ?? c}`);
  await ledger(ctx, "currency", c, -v, reason);
}

// ---------------- inventory ----------------
export async function itemQty(q: Queryable, pid: number, id: string): Promise<number> {
  const [r] = await q.query<{ qty: number }>("SELECT qty FROM inventory WHERE player_id=$1 AND item_id=$2", [pid, id]);
  return r?.qty ?? 0;
}

/** Adds up to maxStack; returns how many were actually added. */
export async function addItem(ctx: Ctx, id: string, qty: number, source: string): Promise<number> {
  const def = itemById(id);
  if (!def) throw new GameError("bad_item", "Неизвестный предмет");
  const have = await itemQty(ctx.q, ctx.pid, id);
  const add = Math.max(0, Math.min(qty, def.maxStack - have));
  if (add <= 0) return 0;
  await ctx.q.query(
    "INSERT INTO inventory (player_id, item_id, qty, source, updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (player_id, item_id) DO UPDATE SET qty = inventory.qty + EXCLUDED.qty, updated_at = EXCLUDED.updated_at",
    [ctx.pid, id, add, source, new Date(ctx.now)],
  );
  await ledger(ctx, "item", id, add, source);
  return add;
}

export async function takeItem(ctx: Ctx, id: string, qty: number, reason: string): Promise<number> {
  const r = await ctx.q.query<{ qty: number }>(
    "UPDATE inventory SET qty = qty - $3, updated_at=$4 WHERE player_id=$1 AND item_id=$2 AND qty >= $3 RETURNING qty",
    [ctx.pid, id, qty, new Date(ctx.now)],
  );
  if (!r.length) throw new GameError("no_item", `Нет предмета: ${itemById(id)?.name ?? id}`);
  await ledger(ctx, "item", id, -qty, reason);
  return r[0].qty;
}

export async function ledger(ctx: Ctx, kind: string, key: string, delta: number, reason: string) {
  await ctx.q.query("INSERT INTO ledger (player_id, kind, key, delta, reason, created_at) VALUES ($1,$2,$3,$4,$5,$6)", [ctx.pid, kind, key, delta, reason.slice(0, 60), new Date(ctx.now)]);
  // «за сутки» in the profile: money — what came in and went out (the net, + or −); weapons and talents — only gained
  // (a talent reset gives back, it does not gain)
  if (kind === "currency") await gain(ctx, key, delta);
  else if (kind === "item" && delta > 0 && itemById(key)?.weapon) await gain(ctx, key, delta);
  else if (kind === "talent" && delta > 0 && reason !== "talent-reset") await gain(ctx, "talents", delta);
}

// ---------------- rewards ----------------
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
  /** «Взлом»: the box this win dropped into the cells, or "full" — the cells were all taken */
  heistBox?: string;
  /** «Баул»: the points this win gave, the level after it and the levels gained */
  baul?: { points: number; level: number; up: number };
}

/** what else listens to the rewards (systems/shodnyak.ts: authority for its tasks); registered at import */
export const rewardHooks: ((ctx: Ctx, got: Granted, reason: string) => Promise<void>)[] = [];

export async function grantReward(ctx: Ctx, r: Reward, reason: string): Promise<Granted> {
  const out: Granted = { xp: 0, currencies: {}, items: [], energy: 0 };
  for (const [c, v] of Object.entries(r.currencies ?? {})) {
    if (v && v > 0) out.currencies[c as Currency] = await addMoney(ctx, c as Currency, v, reason);
  }
  for (const it of r.items ?? []) {
    const got = await addItem(ctx, it.id, it.qty, reason);
    out.items.push(got < it.qty ? { id: it.id, qty: got, lost: it.qty - got } : { id: it.id, qty: got });
  }
  if (r.energy) {
    out.energy = r.energy;
    await addEnergy(ctx, r.energy, reason);
  }
  if (r.achPoints && r.achPoints > 0) {
    await ctx.q.query("UPDATE players SET ach_points = ach_points + $2 WHERE id=$1", [ctx.pid, Math.floor(r.achPoints)]);
    out.achPoints = Math.floor(r.achPoints);
  }
  if (r.xp) {
    const [p] = await ctx.q.query<{ xp: number }>("UPDATE players SET xp = xp + $2 WHERE id=$1 RETURNING xp", [ctx.pid, r.xp]);
    out.xp = r.xp;
    await gain(ctx, "xp", r.xp);
    // where the authority came from (the admin's «Слежка», the user 2026-11-30)
    if (r.xp > 0) await ctx.q.query("INSERT INTO ledger (player_id, kind, key, delta, reason, created_at) VALUES ($1,'xp','xp',$2,$3,$4)", [ctx.pid, r.xp, reason.slice(0, 60), new Date(ctx.now)]);
    const before = levelFromXp(p.xp - r.xp, ctx.cfg.levels).level;
    const after = levelFromXp(p.xp, ctx.cfg.levels).level;
    if (after > before) out.levelUp = { from: before, to: after };
  }
  await ctx.q.query("UPDATE player_stats SET rewards_got = rewards_got + 1 WHERE player_id=$1", [ctx.pid]);
  for (const h of rewardHooks) await h(ctx, out, reason);
  return out;
}

/** Picks an entry by relative weight. */
export function weighted<T>(entries: { v: T; w: number }[], rng: () => number): T {
  const total = entries.reduce((s, e) => s + Math.max(0, e.w), 0);
  let x = rng() * total;
  for (const e of entries) {
    x -= Math.max(0, e.w);
    if (x < 0) return e.v;
  }
  return entries[entries.length - 1].v;
}

/** Stores the result of an action under the client's idempotency key, or returns the stored result. */
export async function idempotent<T>(ctx: Ctx, key: string | undefined, fn: () => Promise<T>): Promise<T> {
  if (!key) return fn();
  const [hit] = await ctx.q.query<{ result: T }>("SELECT result FROM idempotency WHERE player_id=$1 AND key=$2", [ctx.pid, key]);
  if (hit) return hit.result;
  const result = await fn();
  await ctx.q.query("INSERT INTO idempotency (player_id, key, result) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [ctx.pid, key, JSON.stringify(result ?? null)]);
  return result;
}
