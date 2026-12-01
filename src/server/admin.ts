/*
 * Admin panel (outside the game, /admin): overview, players, a player's card with everything about them, the action
 * log, and edits. Every edit goes through one transaction with the player row locked, is written to the ledger with
 * reason `admin:<telegram id>` and to admin_log (who, whom, what, before → after).
 */
import { BAUL_MAX, BAUL_TOTAL, baulLevel } from "../content/baul.ts";
import { send } from "./notify-send.ts";
import { cleanTosyaMode, tosyaNextAt, tosyaVisit } from "../content/tosya.ts";
import { GameError, type Db, type Queryable } from "./db.ts";
import { loadConfig, resetConfigCache } from "./config.ts";
import { cleanEffects } from "../content/events.ts";
import { cleanSchedule, exchangeScheduleText, exchangeWindow } from "../content/currencies.ts";
import { EVENT_BOSSES, cleanEventBosses, eventBossById } from "../content/event-bosses.ts";
import { TATTOO_SETS } from "../content/tattoos.ts";
import { energyNow, moscowDay, type Ctx, type PlayerRow } from "./core.ts";
import { giveStartKit } from "./players.ts";
import { leaveClan } from "./systems/clans.ts";
import { ENERGY } from "../content/levels.ts";
import { CURRENCIES, floorTo, isCurrency } from "../content/currencies.ts";
import { itemById } from "../content/items.ts";
import { levelFromXp } from "../content/levels.ts";
import { talentStop } from "../content/talents.ts";
import { syncTalentExtras } from "./systems/home.ts";
import { equipmentById, pieceUnlockId, piecesCount, roomById, roomsEnergyBonus } from "../content/home.ts";

const n = (v: unknown) => Number(v ?? 0);

/** keep the action log bounded: older entries go away when an admin opens the overview */
const ACTION_LOG_DAYS = 60;

export async function dashboard(db: Db) {
  await db.query(`DELETE FROM action_log WHERE at < now() - interval '${ACTION_LOG_DAYS} days'`);
  const [c] = await db.query<Record<string, number>>(`
    SELECT
      (SELECT COUNT(*) FROM players)::int AS players,
      (SELECT COUNT(*) FROM players WHERE telegram_id IS NOT NULL)::int AS telegram,
      (SELECT COUNT(*) FROM players WHERE created_at > now() - interval '1 day')::int AS new24,
      (SELECT COUNT(*) FROM players WHERE last_seen_at > now() - interval '15 minutes')::int AS online,
      (SELECT COUNT(*) FROM players WHERE last_seen_at > now() - interval '1 day')::int AS active24,
      (SELECT COUNT(*) FROM players WHERE last_seen_at > now() - interval '7 days')::int AS active7,
      (SELECT COUNT(*) FROM players WHERE banned_at IS NOT NULL)::int AS banned,
      (SELECT COUNT(*) FROM fights WHERE status = 'active')::int AS fights,
      (SELECT COUNT(*) FROM boss_hits WHERE created_at > now() - interval '1 day')::int AS hits24,
      (SELECT COALESCE(SUM(damage), 0) FROM boss_hits WHERE created_at > now() - interval '1 day')::bigint AS damage24,
      (SELECT COUNT(*) FROM action_log WHERE at > now() - interval '1 day')::int AS actions24,
      (SELECT COUNT(*) FROM action_log WHERE at > now() - interval '1 day' AND NOT ok)::int AS failed24`);
  const byType = await db.query<{ type: string; total: number; failed: number }>(`
    SELECT type, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT ok)::int AS failed
    FROM action_log WHERE at > now() - interval '1 day' GROUP BY type ORDER BY total DESC`);
  const top = await db.query(`
    SELECT p.id, p.display_name, p.username, p.photo_url, s.total_damage FROM player_stats s JOIN players p ON p.id = s.player_id
    ORDER BY s.total_damage DESC LIMIT 10`);
  // the busiest players of the day: many refused actions are what a script or a cheat looks like
  const suspicious = await db.query(`
    SELECT a.player_id AS id, p.display_name, p.username, p.photo_url, COUNT(*)::int AS total, COUNT(*) FILTER (WHERE NOT a.ok)::int AS failed
    FROM action_log a JOIN players p ON p.id = a.player_id WHERE a.at > now() - interval '1 day'
    GROUP BY a.player_id, p.display_name, p.username, p.photo_url HAVING COUNT(*) FILTER (WHERE NOT a.ok) >= 20
    ORDER BY failed DESC LIMIT 10`);
  // how much of every thing the players hold now (the stickers HODL, the weapons…)
  const items = await db.query(`
    SELECT i.item_id, SUM(i.qty)::bigint AS total, COUNT(*) FILTER (WHERE i.qty > 0)::int AS holders
    FROM inventory i JOIN players p ON p.id = i.player_id WHERE i.qty > 0 AND p.banned_at IS NULL
    GROUP BY i.item_id ORDER BY total DESC`);
  return { counts: c, byType, top, suspicious, items };
}

export async function actions(db: Db, f: { playerId?: number; type?: string; failed?: boolean; before?: number; limit?: number; sinceHours?: number }) {
  const where: string[] = [];
  const args: unknown[] = [];
  if (f.playerId) where.push(`a.player_id = $${args.push(f.playerId)}`);
  if (f.type) where.push(`a.type = $${args.push(f.type)}`);
  if (f.failed) where.push("NOT a.ok");
  if (f.before) where.push(`a.id < $${args.push(f.before)}`);
  if (f.sinceHours) where.push(`a.at > now() - make_interval(hours => $${args.push(Math.min(24 * 60, Math.max(1, Math.floor(f.sinceHours)))) }::int)`);
  const limit = Math.min(500, Math.max(1, f.limit ?? 100));
  return db.query(
    `SELECT a.id, a.player_id, p.display_name, p.username, p.photo_url, p.telegram_id, a.type, a.ok, a.info, a.at
     FROM action_log a LEFT JOIN players p ON p.id = a.player_id
     ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT ${limit}`,
    args,
  );
}

const SORTS = {
  seen: "p.last_seen_at DESC",
  new: "p.created_at DESC",
  xp: "p.xp DESC",
  damage: "COALESCE(s.total_damage, 0) DESC",
} as const;
export type PlayerSort = keyof typeof SORTS;
export const PLAYER_SORTS = Object.keys(SORTS) as PlayerSort[];

export async function players(db: Db, f: { q?: string; sort?: PlayerSort; offset?: number; banned?: boolean }) {
  const where: string[] = [];
  const args: unknown[] = [];
  const q = f.q?.trim();
  if (q) {
    const num = /^\d+$/.test(q) ? Number(q) : null;
    const like = `$${args.push("%" + q.replace(/^@/, "").replace(/[%_\\]/g, "\\$&") + "%")}`;
    where.push(num !== null
      ? `(p.id = $${args.push(num)} OR p.telegram_id = $${args.length} OR p.display_name ILIKE ${like} OR p.username ILIKE ${like})`
      : `(p.display_name ILIKE ${like} OR p.username ILIKE ${like})`);
  }
  if (f.banned) where.push("p.banned_at IS NOT NULL");
  const sql = (cols: string, tail: string) => `
    SELECT ${cols} FROM players p
    LEFT JOIN player_stats s ON s.player_id = p.id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ${tail}`;
  const offset = Math.max(0, Math.floor(f.offset ?? 0));
  const rows = await db.query(
    sql(
      "p.id, p.telegram_id, p.username, p.display_name, p.photo_url, p.xp, p.created_at, p.last_seen_at, p.active_days, p.banned_at, COALESCE(s.total_damage, 0) AS damage",
      `ORDER BY ${SORTS[f.sort ?? "seen"] ?? SORTS.seen}, p.id DESC LIMIT 50 OFFSET ${offset}`,
    ),
    args,
  );
  const [{ total }] = await db.query<{ total: number }>(sql("COUNT(*)::int AS total", ""), args);
  const cfg = await loadConfig(db);
  return { total, rows: rows.map((r) => ({ ...r, level: levelFromXp(n(r.xp), cfg.levels).level })) };
}

export async function player(db: Db, id: number) {
  const cfg = await loadConfig(db);
  const [p] = await db.query<PlayerRow & { guest_id: string | null; banned_at: Date | null; ban_reason: string | null; talents: number }>("SELECT * FROM players WHERE id=$1", [id]);
  if (!p) throw new GameError("no_player", "Игрок не найден", 404);
  const e = energyNow(p.energy, new Date(p.energy_at).getTime(), Date.now(), { ...cfg.energy, max: cfg.energy.max + Number(p.energy_bonus ?? 0) + Number((p as { talent_energy?: number }).talent_energy ?? 0) });
  const [wallet, inventory, [stats], talents, [clan], fights, acts, ledger, admin, [look]] = await Promise.all([
    db.query<{ currency: string; amount: number }>("SELECT currency, amount FROM wallets WHERE player_id=$1", [id]),
    db.query<{ item_id: string; qty: number; source: string | null; updated_at: Date }>("SELECT item_id, qty, source, updated_at FROM inventory WHERE player_id=$1 AND qty > 0 ORDER BY item_id", [id]),
    db.query("SELECT * FROM player_stats WHERE player_id=$1", [id]),
    db.query("SELECT weapon_id, branch, level FROM player_talents WHERE player_id=$1 AND level > 0 ORDER BY weapon_id, branch", [id]),
    db.query("SELECT c.id, c.name, c.tag, m.role FROM clan_members m JOIN clans c ON c.id = m.clan_id WHERE m.player_id=$1", [id]),
    db.query("SELECT id, boss_id, status, solo, started_at, ended_at, my_damage, my_hits, reward FROM fights WHERE player_id=$1 ORDER BY id DESC LIMIT 30", [id]),
    actions(db, { playerId: id, limit: 200 }),
    db.query("SELECT id, kind, key, delta, reason, created_at FROM ledger WHERE player_id=$1 ORDER BY id DESC LIMIT 300", [id]),
    db.query(`SELECT a.id, a.admin_tg, ${ADMIN_COLS}, a.op, a.info, a.at FROM admin_log a LEFT JOIN players ap ON ap.telegram_id = a.admin_tg WHERE a.player_id=$1 ORDER BY a.id DESC LIMIT 100`, [id]),
    db.query<{ room: string | null; rooms: unknown }>("SELECT room, rooms FROM appearance WHERE player_id=$1", [id]),
  ]);
  const chairMask = Number((await db.query<{ pieces: number }>("SELECT pieces FROM player_equipment WHERE player_id=$1 AND equipment_id='chair'", [id]))[0]?.pieces ?? 0);
  const roomsRaw = typeof look?.rooms === "string" ? JSON.parse(look.rooms) : look?.rooms;
  const money = Object.fromEntries(CURRENCIES.map((c) => [c, n(wallet.find((w) => w.currency === c)?.amount)]));
  const baulPts = n((await db.query<{ n: number }>("SELECT n FROM player_counters WHERE player_id=$1 AND key='baul_pts'", [id]))[0]?.n);
  return {
    player: { ...p, level: levelFromXp(n(p.xp), cfg.levels).level, energyNow: e.energy, baulLevel: baulLevel(baulPts).level },
    money,
    inventory: inventory.map((r) => ({ ...r, name: itemById(r.item_id)?.name ?? r.item_id, category: itemById(r.item_id)?.category ?? "?" })),
    stats: stats ?? null,
    talents,
    clan: clan ?? null,
    fights,
    actions: acts,
    ledger,
    admin,
    rooms: { have: Array.isArray(roomsRaw) && roomsRaw.length ? roomsRaw.map(String) : ["basic"], current: look?.room ?? "basic" },
    chairs: chairMask,
  };
}

/** the admin as a player of the game (same Telegram id): name, avatar and username for the log */
const ADMIN_COLS = `ap.display_name AS admin_name, ap.username AS admin_username, ap.photo_url AS admin_photo`;

export async function adminLog(db: Db, before?: number) {
  return db.query(
    `SELECT a.id, a.admin_tg, ${ADMIN_COLS}, a.player_id, p.display_name, p.username, p.photo_url, p.telegram_id, a.op, a.info, a.at
     FROM admin_log a LEFT JOIN players p ON p.id = a.player_id LEFT JOIN players ap ON ap.telegram_id = a.admin_tg
     ${before ? "WHERE a.id < $1" : ""} ORDER BY a.id DESC LIMIT 200`,
    before ? [before] : [],
  );
}

// ---------------- edits ----------------
export type Edit =
  | { op: "set_money"; currency: string; amount: number }
  | { op: "set_item"; item: string; qty: number }
  | { op: "add_item"; item: string; delta: number }
  | { op: "set_xp"; value: number }
  | { op: "set_poker_xp"; value: number }
  | { op: "set_zonk_xp"; value: number }
  | { op: "set_energy"; value: number }
  | { op: "set_talents"; value: number }
  | { op: "set_talent"; weapon: string; branch: string; level: number }
  | { op: "set_name"; value: string }
  | { op: "boss_limit_reset" }
  | { op: "set_baul_level"; value: number }
  | { op: "give_tattoo_set"; set: string }
  | { op: "give_room"; room: string; own?: boolean }
  | { op: "give_piece"; equipment: string; piece: number; own?: boolean }
  | { op: "ban"; reason: string }
  | { op: "unban" }
  | { op: "reset" };
export const EDIT_OPS = ["set_money", "set_item", "add_item", "set_xp", "set_poker_xp", "set_zonk_xp", "set_energy", "set_talents", "set_talent", "set_name", "ban", "unban", "reset", "boss_limit_reset", "give_tattoo_set", "give_room", "give_piece", "set_baul_level"] as const;

/**
 * Everything a player has earned, keyed by player_id. The reset wipes these and gives the starting kit again.
 * Kept: the account itself (Telegram id, name, avatar, ban), the logs (ledger, action_log, admin_log) and the shared
 * history (boss_hits, social_log, duels) — what the achievements count from them starts at players.progress_reset_at.
 * Every own counter on the players row goes back to zero too (levels of the mini games, achievement points, the
 * tutorial and the first-steps gift), so the game starts over.
 */
const PROGRESS_TABLES = [
  "wallets", "inventory", "cooldowns", "appearance", "player_stats", "fights", "boss_damage", "task_progress",
  "location_claims", "yard", "yard_items", "daily_login", "slot_spins", "player_equipment", "daily_quests",
  "notifications", "weekly_stats", "week_results", "prizes", "achievements", "boss_pity", "player_unlocks",
  "player_talents", "idempotency", "games", "upgraded_items", "clan_requests", "stash_sets", "stash_wishes",
  "location_business", "business_lines", "location_night_rep", "boss_medals", "player_counters", "player_biceps", "location_rep", "upgrade_spins",
  "game_daily", "game_weekly", "clan_boss_hits", "notes", "bj_seats", "bj_invites", "promises", "shod_tasks", "shod_slots", "shod_boost", "zarub_seats", "zarub_stats",
] as const;

const bad = (m: string) => new GameError("bad_request", m, 400);
function wholeIn(v: number, min: number, max: number, what: string): number {
  if (!Number.isFinite(v) || Math.floor(v) !== v || v < min || v > max) throw bad(`${what}: целое от ${min} до ${max}`);
  return v;
}

async function note(q: Queryable, adminTg: number, pid: number, op: string, info: Record<string, unknown>) {
  await q.query("INSERT INTO admin_log (admin_tg, player_id, op, info) VALUES ($1,$2,$3,$4)", [adminTg, pid, op, JSON.stringify(info)]);
}
async function ledgerRow(q: Queryable, pid: number, kind: string, key: string, delta: number, adminTg: number) {
  if (delta !== 0) await q.query("INSERT INTO ledger (player_id, kind, key, delta, reason) VALUES ($1,$2,$3,$4,$5)", [pid, kind, key, delta, `admin:${adminTg}`]);
}

/** Applies one edit; returns before/after for the panel. */
export async function edit(db: Db, adminTg: number, pid: number, e: Edit) {
  return db.tx(async (q) => {
    const [p] = await q.query<PlayerRow & { talents: number; banned_at: Date | null }>("SELECT * FROM players WHERE id=$1 FOR UPDATE", [pid]);
    if (!p) throw new GameError("no_player", "Игрок не найден", 404);
    let info: Record<string, unknown>;
    switch (e.op) {
      case "set_money": {
        if (!isCurrency(e.currency)) throw bad("Неизвестная валюта");
        if (!Number.isFinite(e.amount) || e.amount < 0 || e.amount > 1e15) throw bad("Сумма: от 0 до 10^15");
        const to = floorTo(e.currency, e.amount);
        const [w] = await q.query<{ amount: number }>("SELECT amount FROM wallets WHERE player_id=$1 AND currency=$2", [pid, e.currency]);
        const from = n(w?.amount);
        await q.query(
          "INSERT INTO wallets (player_id, currency, amount) VALUES ($1,$2,$3) ON CONFLICT (player_id, currency) DO UPDATE SET amount = EXCLUDED.amount",
          [pid, e.currency, to],
        );
        await ledgerRow(q, pid, "currency", e.currency, Math.round((to - from) * 1e8) / 1e8, adminTg);
        info = { currency: e.currency, from, to };
        break;
      }
      case "set_item": {
        const def = itemById(e.item);
        if (!def) throw bad("Неизвестный предмет");
        const to = wholeIn(e.qty, 0, def.maxStack, `Количество «${def.name}»`);
        const [r] = await q.query<{ qty: number }>("SELECT qty FROM inventory WHERE player_id=$1 AND item_id=$2", [pid, e.item]);
        const from = r?.qty ?? 0;
        if (to === 0) {
          await q.query("DELETE FROM inventory WHERE player_id=$1 AND item_id=$2", [pid, e.item]);
          // a removed piece of clothing comes off the character too
          if (def.slot) await q.query("UPDATE appearance SET equipped = equipped - $2::text WHERE player_id=$1 AND equipped->>$2::text = $3", [pid, def.slot, def.id]);
        } else {
          await q.query(
            "INSERT INTO inventory (player_id, item_id, qty, source, updated_at) VALUES ($1,$2,$3,'admin',now()) ON CONFLICT (player_id, item_id) DO UPDATE SET qty = EXCLUDED.qty, updated_at = now()",
            [pid, e.item, to],
          );
        }
        await ledgerRow(q, pid, "item", e.item, to - from, adminTg);
        info = { item: e.item, from, to };
        break;
      }
      case "add_item": {
        // boss passes and anything else: add (or take away) a number on top of what the player has
        const def = itemById(e.item);
        if (!def) throw bad("Неизвестный предмет");
        const delta = wholeIn(e.delta, -def.maxStack, def.maxStack, `Сколько добавить «${def.name}»`);
        const [r] = await q.query<{ qty: number }>("SELECT qty FROM inventory WHERE player_id=$1 AND item_id=$2 FOR UPDATE", [pid, e.item]);
        const from = r?.qty ?? 0;
        const to = Math.max(0, Math.min(def.maxStack, from + delta));
        if (to === 0) await q.query("DELETE FROM inventory WHERE player_id=$1 AND item_id=$2", [pid, e.item]);
        else {
          await q.query(
            "INSERT INTO inventory (player_id, item_id, qty, source, updated_at) VALUES ($1,$2,$3,'admin',now()) ON CONFLICT (player_id, item_id) DO UPDATE SET qty = EXCLUDED.qty, updated_at = now()",
            [pid, e.item, to],
          );
        }
        await ledgerRow(q, pid, "item", e.item, to - from, adminTg);
        info = { item: e.item, from, to };
        break;
      }
      case "set_xp": {
        const to = wholeIn(e.value, 0, 1e12, "Авторитет");
        await q.query("UPDATE players SET xp=$2 WHERE id=$1", [pid, to]);
        await ledgerRow(q, pid, "xp", "xp", to - n(p.xp), adminTg);
        info = { from: n(p.xp), to };
        break;
      }
      case "set_poker_xp":
      case "set_zonk_xp": {
        const col = e.op === "set_poker_xp" ? "poker_xp" : "zonk_xp";
        const to = wholeIn(e.value, 0, 1e9, e.op === "set_poker_xp" ? "Опыт покера" : "Опыт зонка");
        const from = n((p as unknown as Record<string, unknown>)[col]);
        await q.query(`UPDATE players SET ${col}=$2 WHERE id=$1`, [pid, to]);
        await ledgerRow(q, pid, "xp", col, to - from, adminTg);
        info = { from, to };
        break;
      }
      case "set_baul_level": {
        // «Баул»: its points set to the level's threshold; the bag is rolled anew for it
        const to = wholeIn(e.value, 0, BAUL_MAX, "Уровень баула");
        const [c] = await q.query<{ n: number }>("SELECT n FROM player_counters WHERE player_id=$1 AND key='baul_pts'", [pid]);
        const from = baulLevel(n(c?.n)).level;
        await q.query("INSERT INTO player_counters (player_id, key, n) VALUES ($1,'baul_pts',$2) ON CONFLICT (player_id, key) DO UPDATE SET n=EXCLUDED.n", [pid, to ? BAUL_TOTAL[to - 1] : 0]);
        await q.query("DELETE FROM baul_packs WHERE player_id=$1", [pid]);
        info = { from, to };
        break;
      }
      case "set_energy": {
        const to = wholeIn(e.value, 0, 1_000_000, "Энергия");
        const cfg = await loadConfig(q);
        const from = energyNow(p.energy, new Date(p.energy_at).getTime(), Date.now(), { ...cfg.energy, max: cfg.energy.max + Number((p as { energy_bonus?: number }).energy_bonus ?? 0) }).energy;
        await q.query("UPDATE players SET energy=$2, energy_at=now() WHERE id=$1", [pid, to]);
        await ledgerRow(q, pid, "energy", "energy", to - from, adminTg);
        info = { from, to };
        break;
      }
      case "set_talents": {
        const to = wholeIn(e.value, 0, 100_000, "Свободные таланты");
        await q.query("UPDATE players SET talents=$2 WHERE id=$1", [pid, to]);
        await ledgerRow(q, pid, "talent", "talent", to - n(p.talents), adminTg);
        info = { from: n(p.talents), to };
        break;
      }
      case "set_talent": {
        const br = talentStop(String(e.weapon), String(e.branch));
        if (!br) throw bad("Неизвестное улучшение");
        const to = wholeIn(e.level, 0, br.max, `Уровень «${br.name}»`);
        const [r] = await q.query<{ level: number }>("SELECT level FROM player_talents WHERE player_id=$1 AND weapon_id=$2 AND branch=$3", [pid, e.weapon, e.branch]);
        await q.query(
          "INSERT INTO player_talents (player_id, weapon_id, branch, level) VALUES ($1,$2,$3,$4) ON CONFLICT (player_id, weapon_id, branch) DO UPDATE SET level = EXCLUDED.level",
          [pid, e.weapon, e.branch, to],
        );
        await syncTalentExtras(q, pid);
        info = { weapon: e.weapon, branch: e.branch, from: r?.level ?? 0, to };
        break;
      }
      case "boss_limit_reset": {
        // today's finished fights stop counting toward the daily limit: their day goes back (fights.day is only for the limit)
        const day = moscowDay(Date.now());
        const r = await q.query("UPDATE fights SET day = day - 36500 WHERE player_id=$1 AND day=$2 AND status <> 'active' RETURNING id", [pid, day]);
        info = { fights: r.length };
        break;
      }
      case "give_tattoo_set": {
        const set = TATTOO_SETS.find((s) => s.id === e.set);
        if (!set) throw bad("Нет такого сета наколок");
        let added = 0;
        for (const piece of set.pieces) {
          const r = await q.query(
            "INSERT INTO inventory (player_id, item_id, qty, source, updated_at) VALUES ($1,$2,1,'admin',now()) ON CONFLICT (player_id, item_id) DO UPDATE SET qty = GREATEST(inventory.qty, 1), updated_at = now() RETURNING (xmax = 0) AS fresh",
            [pid, piece.id],
          );
          if ((r[0] as { fresh?: boolean })?.fresh) { added++; await ledgerRow(q, pid, "item", piece.id, 1, adminTg); }
        }
        info = { set: set.name, added };
        break;
      }
      case "give_room": {
        const def = roomById(e.room);
        if (!def || def.id === "basic") throw bad("Нет такой комнаты");
        const own = e.own !== false;
        const [a] = await q.query<{ room: string | null; rooms: unknown }>("SELECT room, rooms FROM appearance WHERE player_id=$1 FOR UPDATE", [pid]);
        if (!a) throw bad("У игрока нет внешности — пусть зайдёт в игру");
        const raw = typeof a.rooms === "string" ? JSON.parse(a.rooms) : a.rooms;
        const have: string[] = Array.isArray(raw) && raw.length ? raw.map(String) : ["basic"];
        if (!have.includes("basic")) have.unshift("basic");
        const rooms = own ? (have.includes(def.id) ? have : [...have, def.id]) : have.filter((r) => r !== def.id);
        const room = !own && a.room === def.id ? "basic" : a.room;
        await q.query("UPDATE appearance SET rooms=$2, room=$3 WHERE player_id=$1", [pid, JSON.stringify(rooms), room]);
        await q.query("UPDATE players SET energy_bonus=$2 WHERE id=$1", [pid, roomsEnergyBonus(rooms)]);
        info = { room: def.name, own, changed: rooms.length !== have.length };
        break;
      }
      // a room thing (a chair, a desk, a monitor) owned outright — or taken back — without its boss drop and its price
      case "give_piece": {
        const def = equipmentById(e.equipment);
        const k = Math.floor(Number(e.piece));
        const pc = def?.pieces?.[k - 1];
        if (!def || !pc) throw bad("Нет такой вещи");
        const own = e.own !== false;
        const [row] = await q.query<{ pieces: number }>("SELECT pieces FROM player_equipment WHERE player_id=$1 AND equipment_id=$2 FOR UPDATE", [pid, def.id]);
        const before = Number(row?.pieces ?? 0);
        const mask = own ? before | (1 << (k - 1)) : before & ~(1 << (k - 1));
        await q.query(
          `INSERT INTO player_equipment (player_id, equipment_id, level, pieces) VALUES ($1,$2,$3,$4)
           ON CONFLICT (player_id, equipment_id) DO UPDATE SET pieces = EXCLUDED.pieces, level = EXCLUDED.level`,
          [pid, def.id, piecesCount(mask), mask],
        );
        if (own && pc.drop) await q.query("INSERT INTO player_unlocks (player_id, item_id, boss_id, at) VALUES ($1,$2,$3,now()) ON CONFLICT DO NOTHING", [pid, pieceUnlockId(pc.art), pc.drop.boss]);
        // taken back while it stands in the room: the room shows the free one (the stool) instead
        if (!own) await q.query("UPDATE appearance SET decor = decor - $2::text WHERE player_id=$1 AND (decor->>$2)::int = $3", [pid, def.id, k]);
        info = { piece: pc.name, own, changed: mask !== before };
        break;
      }
      case "set_name": {
        const to = String(e.value ?? "").trim();
        if (to.length < 1 || to.length > 32) throw bad("Имя: от 1 до 32 символов");
        await q.query("UPDATE players SET display_name=$2 WHERE id=$1", [pid, to]);
        info = { from: p.display_name, to };
        break;
      }
      case "ban": {
        const reason = String(e.reason ?? "").trim().slice(0, 200);
        await q.query("UPDATE players SET banned_at=now(), ban_reason=$2 WHERE id=$1", [pid, reason || null]);
        info = { reason };
        break;
      }
      case "reset": {
        // what was there, for the log
        const [st] = await q.query<{ total_damage: number }>("SELECT total_damage FROM player_stats WHERE player_id=$1", [pid]);
        const money = await q.query<{ currency: string; amount: number }>("SELECT currency, amount FROM wallets WHERE player_id=$1", [pid]);
        const before = { xp: n(p.xp), talents: n(p.talents), damage: n(st?.total_damage), money: Object.fromEntries(money.map((m) => [m.currency, n(m.amount)])) };
        // out of the clan first (a leader hands the clan to the oldest member; an empty clan is closed)
        if ((await q.query("SELECT 1 FROM clan_members WHERE player_id=$1", [pid])).length) await leaveClan({ q, pid } as Ctx);
        for (const t of PROGRESS_TABLES) await q.query(`DELETE FROM ${t} WHERE player_id=$1`, [pid]);
        await q.query("DELETE FROM stash_gifts WHERE from_id=$1 OR to_id=$1", [pid]);
        await q.query(
          `UPDATE players SET xp=0, talents=0, energy_bonus=0, talent_energy=0, talent_biceps=0, energy=$2, energy_at=now(), clan_id=NULL,
             ach_points=0, ach_boxes_opened=0, poker_xp=0, zonk_xp=0, slot_xp=0, stash_energy=0, talent_auto=false,
             roach_day=NULL, roach_n=0, roach_at=NULL, help_seen='[]'::jsonb, progress_reset_at=now() WHERE id=$1`,
          [pid, ENERGY.start],
        );
        await giveStartKit(q, pid);
        info = { before };
        break;
      }
      case "unban": {
        await q.query("UPDATE players SET banned_at=NULL, ban_reason=NULL WHERE id=$1", [pid]);
        info = {};
        break;
      }
      default:
        throw bad("Неизвестная правка");
    }
    await note(q, adminTg, pid, e.op, info);
    return { op: e.op, ...info };
  });
}

// ---------------- game events (src/content/events.ts) ----------------
export async function events(db: Db) {
  return db.query(`SELECT id, title, description, starts_at, ends_at, effects, enabled, created_by, created_at FROM game_events ORDER BY starts_at DESC, id DESC LIMIT 200`);
}

export interface EventInput { id?: number; title: string; description?: string; startsAt: string; endsAt: string; effects?: unknown; enabled?: boolean }

export async function eventSave(db: Db, adminTg: number, e: EventInput) {
  const title = String(e.title ?? "").trim().slice(0, 80);
  if (!title) throw new GameError("bad_event", "Нужно название события");
  const description = String(e.description ?? "").trim().slice(0, 1000);
  const starts = new Date(e.startsAt), ends = new Date(e.endsAt);
  if (!Number.isFinite(starts.getTime()) || !Number.isFinite(ends.getTime())) throw new GameError("bad_event", "Укажи даты начала и конца");
  if (ends <= starts) throw new GameError("bad_event", "Конец должен быть позже начала");
  const effects = cleanEffects(e.effects);
  const enabled = e.enabled !== false;
  if (e.id) {
    const [r] = await db.query(
      "UPDATE game_events SET title=$2, description=$3, starts_at=$4, ends_at=$5, effects=$6, enabled=$7 WHERE id=$1 RETURNING id",
      [e.id, title, description, starts, ends, JSON.stringify(effects), enabled],
    );
    if (!r) throw new GameError("no_event", "Событие не найдено", 404);
  } else {
    await db.query(
      "INSERT INTO game_events (title, description, starts_at, ends_at, effects, enabled, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [title, description, starts, ends, JSON.stringify(effects), enabled, adminTg],
    );
  }
  resetConfigCache();
  return events(db);
}

export async function eventDelete(db: Db, id: number) {
  await db.query("DELETE FROM game_events WHERE id=$1", [id]);
  resetConfigCache();
  return events(db);
}

/* «Ивенты: Обменник»: the exchanger's working days and hours (config key `exchange.schedule`, content/currencies.ts) */
/** «Ивенты: боссы» — which event bosses are in the game (config "event.bosses") */
export async function eventBosses(db: Db) {
  const cfg = await loadConfig(db);
  return { bosses: EVENT_BOSSES.map((b) => ({ id: b.id, name: b.name, hp: b.hp, portrait: b.portrait, on: !!cfg.eventBosses[b.id] })) };
}
/** «Сбросить лимит на боссов всем»: today's finished fights of every player stop counting toward the daily limit */
/**
 * «Вайп» (the user 2026-11-29: before the release every player starts over — the first entry, the look, everything):
 * every table of the game is emptied, the players too (they come back as new ones on their next entry). Kept: the
 * settings (config, the admin's events), the admin log and logins, the migrations, and the Stars payments (copied to
 * donate_payments_archive first: the players they point to are gone). The players' devices forget what they kept
 * (config «wipe» → state.wipeAt). Only with the word typed in.
 */
export const WIPE_WORD = "ВАЙП";
const WIPE_KEEP = new Set(["config", "admin_log", "admin_login_codes", "schema_meta", "game_events", "donate_payments_archive"]);
export async function wipePreview(db: Db) {
  const [p] = await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM players");
  const [c] = await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM clans");
  return { players: Number(p?.n ?? 0), clans: Number(c?.n ?? 0), word: WIPE_WORD };
}
export async function wipeAll(db: Db, adminTg: number, word: unknown) {
  if (word !== WIPE_WORD) throw new GameError("bad_request", `Впиши слово ${WIPE_WORD}`, 400);
  const before = await wipePreview(db);
  const tables = (await db.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname='public'")).map((r) => r.t).filter((t) => !WIPE_KEEP.has(t));
  const at = Date.now();
  await db.tx(async (q) => {
    if (tables.includes("donate_payments")) {
      await q.query("CREATE TABLE IF NOT EXISTS donate_payments_archive AS SELECT d.*, now() AS archived_at FROM donate_payments d WHERE false");
      await q.query("INSERT INTO donate_payments_archive SELECT d.*, now() FROM donate_payments d");
    }
    await q.query(`TRUNCATE TABLE ${tables.map((t) => `"${t.replace(/"/g, "")}"`).join(", ")} RESTART IDENTITY CASCADE`);
    await q.query("INSERT INTO config (key, value) VALUES ('wipe', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify({ at })]);
    await q.query("INSERT INTO admin_log (admin_tg, player_id, op, info) VALUES ($1, NULL, 'wipe', $2)", [adminTg, JSON.stringify({ ...before, tables: tables.length })]);
  });
  resetConfigCache();
  return { ...before, tables: tables.length, at };
}

export async function bossLimitResetAll(db: Db, adminTg: number) {
  const day = moscowDay(Date.now());
  const r = await db.query<{ player_id: number }>("UPDATE fights SET day = day - 36500 WHERE day=$1 AND status <> 'active' RETURNING player_id", [day]);
  const players = new Set(r.map((x) => x.player_id)).size;
  await db.query("INSERT INTO admin_log (admin_tg, player_id, op, info) VALUES ($1, NULL, 'boss_limit_reset_all', $2)", [adminTg, JSON.stringify({ fights: r.length, players })]).catch(() => undefined);
  return { fights: r.length, players };
}
export async function eventBossSet(db: Db, id: unknown, on: unknown) {
  if (typeof id !== "string" || !eventBossById(id)) throw new GameError("bad_request", "Нет такого ивент-босса", 400);
  const cfg = await loadConfig(db);
  const next = cleanEventBosses({ ...cfg.eventBosses, [id]: on === true });
  await db.query("INSERT INTO config (key, value) VALUES ('event.bosses', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(next)]);
  resetConfigCache();
  return eventBosses(db);
}
export async function exchangeSchedule(db: Db) {
  const cfg = await loadConfig(db);
  return { schedule: cfg.exchange.schedule, window: exchangeWindow(Date.now(), cfg.exchange.schedule), text: exchangeScheduleText(cfg.exchange.schedule) };
}
export async function exchangeScheduleSave(db: Db, v: unknown) {
  const s = cleanSchedule(v);
  await db.query("INSERT INTO config (key, value) VALUES ('exchange.schedule', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(s)]);
  resetConfigCache();
  return exchangeSchedule(db);
}

/** «Колесо удачи»: shown to the players or not (the admins see it always); the jackpot can be set by hand */
export async function fortuneAdmin(db: Db) {
  const cfg = await loadConfig(db);
  const [g] = await db.query<{ jackpot: number; spins: number; winner_id: number | null; winner_amount: number | null; won_at: Date | null; name: string | null }>(
    "SELECT g.jackpot, g.spins, g.winner_id, g.winner_amount, g.won_at, p.display_name AS name FROM fortune_global g LEFT JOIN players p ON p.id = g.winner_id WHERE g.id='_all'");
  return { on: cfg.fortune.on, jackpot: Number(g?.jackpot ?? 0), spins: Number(g?.spins ?? 0), winner: g?.winner_id ? { id: Number(g.winner_id), name: g.name, amount: Number(g.winner_amount ?? 0), at: g.won_at ? new Date(g.won_at).getTime() : 0 } : null };
}
export async function fortuneSet(db: Db, adminTg: number, body: Record<string, unknown>) {
  if (typeof body.on === "boolean") {
    await db.query("INSERT INTO config (key, value) VALUES ('fortune', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify({ on: body.on })]);
    resetConfigCache();
  }
  if (typeof body.jackpot === "number" && Number.isFinite(body.jackpot) && body.jackpot >= 0) {
    await db.query("INSERT INTO fortune_global (id, jackpot) VALUES ('_all', $1) ON CONFLICT (id) DO UPDATE SET jackpot=$1", [Math.floor(body.jackpot)]);
  }
  console.info(JSON.stringify({ msg: "admin.fortune", adminTg, on: body.on, jackpot: body.jackpot }));
  return fortuneAdmin(db);
}

/** «Захват»: the clans' raids on the yards for all the players, or only for the admins */
export async function raidsAdmin(db: Db) {
  return { on: (await loadConfig(db)).raids.on };
}
export async function raidsSet(db: Db, adminTg: number, body: Record<string, unknown>) {
  if (typeof body.on === "boolean") {
    await db.query("INSERT INTO config (key, value) VALUES ('raids', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify({ on: body.on })]);
    resetConfigCache();
  }
  console.info(JSON.stringify({ msg: "admin.raids", adminTg, on: body.on }));
  return raidsAdmin(db);
}

/** «Календарь»: the month's tasks for the players instead of the daily quests (the admins see them always) */
export async function monthlyAdmin(db: Db) {
  return { on: (await loadConfig(db)).monthly.on };
}
export async function monthlySet(db: Db, adminTg: number, body: Record<string, unknown>) {
  if (typeof body.on === "boolean") {
    await db.query("INSERT INTO config (key, value) VALUES ('monthly', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify({ on: body.on })]);
    resetConfigCache();
  }
  console.info(JSON.stringify({ msg: "admin.monthly", adminTg, on: body.on }));
  return monthlyAdmin(db);
}

/** «Технические работы»: closes the game for everyone but the admins (http.ts maintenanceGate) */
export async function maintenance(db: Db) {
  return (await loadConfig(db)).maintenance;
}
export async function maintenanceSet(db: Db, adminTg: number, on: boolean, text: unknown) {
  const t = typeof text === "string" && text.trim() ? text.trim().slice(0, 300) : undefined;
  await db.query("INSERT INTO config (key, value) VALUES ('maintenance', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify({ on, ...(t ? { text: t } : {}) })]);
  resetConfigCache();
  console.info(JSON.stringify({ msg: "admin.maintenance", adminTg, on }));
  return maintenance(db);
}

/** «Тося»: his own schedule (auto), here all day (on) or away (off) */
export async function tosya(db: Db) {
  const cfg = await loadConfig(db);
  const v = tosyaVisit(Date.now(), cfg.tosya);
  return { mode: cfg.tosya.mode, here: !!v, endsAt: v?.endsAt ?? null, nextAt: v ? null : tosyaNextAt(Date.now(), cfg.tosya) };
}
/** «Запустить» / «Обнулить» (run: a new visit from now — every tray full again), «Остановить» (off), «Сам» (auto) */
export async function tosyaSet(db: Db, mode: unknown) {
  const m = cleanTosyaMode(mode === "run" ? { mode: "run", at: Date.now() } : mode === "off" ? "off" : "auto");
  await db.query("INSERT INTO config (key, value) VALUES ('tosya', $1) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(m)]);
  resetConfigCache();
  return tosya(db);
}

/**
 * «Рассылка»: a message from the bot to every player who has notifications on (with the «Играть» button). `test` — only
 * to the admin himself, at once. The rest go out through the reminder queue (notify-send.ts): ~40 every 20 seconds,
 * not at night (00:00–09:00 МСК — they wait till the morning).
 */
export async function broadcast(db: Db, adminTg: number, text: unknown, test: boolean) {
  const t = typeof text === "string" ? text.trim().slice(0, 1000) : "";
  if (!t) throw new GameError("bad_request", "Напишите текст рассылки", 400);
  if (test) {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) throw new GameError("no_bot", "Бот не настроен", 400);
    const r = await send(token, adminTg, t);
    if (r !== "ok") throw new GameError("send_failed", r === "blocked" ? "Бот не может написать вам — откройте бота и нажмите «Старт»" : "Telegram не ответил, попробуйте ещё раз", 400);
    return { test: true, sent: 1 };
  }
  const rows = await db.query<{ n: number }>(
    `WITH r AS (
       INSERT INTO notifications (player_id, kind, due_at, sent_at, meta)
       SELECT id, 'broadcast', now(), NULL, jsonb_build_object('text', $1::text) FROM players
       WHERE telegram_id IS NOT NULL AND notify_on AND NOT pm_blocked AND banned_at IS NULL
       ON CONFLICT (player_id, kind) DO UPDATE SET due_at = excluded.due_at, sent_at = NULL, meta = excluded.meta
       RETURNING 1)
     SELECT COUNT(*)::int AS n FROM r`,
    [t],
  );
  console.info(JSON.stringify({ msg: "admin.broadcast", adminTg, n: rows[0]?.n ?? 0 }));
  return { test: false, queued: Number(rows[0]?.n ?? 0) };
}

/**
 * «Воронка новичков»: players who came in the last `days` days (Telegram only, not banned) and how far they got:
 * the share who ever did each step, who did it within their first hour, the comebacks, and what the ones who never
 * came back did last (where they stopped). From action_log (kept ACTION_LOG_DAYS days).
 */
export const FUNNEL_STEPS: { id: string; name: string; types: string[] }[] = [
  { id: "yard", name: "Подобрал находку во дворе", types: ["yard_pick"] },
  { id: "task", name: "Выполнил задание в локации", types: ["task"] },
  { id: "hit", name: "Ударил босса", types: ["attack"] },
  { id: "zonk", name: "Сыграл в зонк", types: ["game_start", "zonk_move"] },
  { id: "starter", name: "Забрал подарок «Первых шагов»", types: ["starter_gift"] },
  { id: "won", name: "Забрал награду за босса", types: ["fight_claim"] },
  { id: "buy", name: "Купил в магазине", types: ["buy"] },
  { id: "equip", name: "Надел вещь", types: ["equip"] },
  { id: "look", name: "Менял внешность / комнату", types: ["look_set", "decor_set", "decor_save", "room_set"] },
  { id: "daily", name: "Забрал бонус за вход", types: ["daily_claim"] },
  { id: "quest", name: "Забрал задание дня", types: ["quest_claim", "quest_chest"] },
  { id: "talent", name: "Вложил талант", types: ["talent_up", "talent_auto"] },
  { id: "social", name: "Зашёл к другому (бицуха/наезд/харк)", types: ["social_pump", "social_fight", "social_spit"] },
  { id: "friends", name: "Друзья (заявки)", types: ["friend_add", "friend_answer", "friend_remove"] },
  { id: "slots", name: "Крутил 777", types: ["slots_spin"] },
];
export async function funnel(db: Db, days = 30) {
  const d = Math.max(1, Math.min(60, Math.floor(days)));
  const cohort = `SELECT id, created_at FROM players WHERE telegram_id IS NOT NULL AND banned_at IS NULL AND created_at > now() - interval '${d} days'`;
  const [tot] = await db.query<{ n: number; old24: number; old7d: number }>(
    `SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE created_at < now() - interval '48 hours')::int AS old24,
            COUNT(*) FILTER (WHERE created_at < now() - interval '8 days')::int AS old7d FROM (${cohort}) c`,
  );
  const steps = [];
  for (const s of FUNNEL_STEPS) {
    // hits are not in the action log — they are in boss_hits
    const [r] = await db.query<{ ever: number; hour: number }>(
      s.id === "hit"
        ? `SELECT COUNT(DISTINCT c.id)::int AS ever,
                  COUNT(DISTINCT c.id) FILTER (WHERE h.created_at < c.created_at + interval '1 hour')::int AS hour
           FROM (${cohort}) c JOIN fights f ON f.player_id = c.id JOIN boss_hits h ON h.fight_id = f.id AND h.player_id = c.id`
        : `SELECT COUNT(DISTINCT c.id)::int AS ever,
                  COUNT(DISTINCT c.id) FILTER (WHERE a.at < c.created_at + interval '1 hour')::int AS hour
           FROM (${cohort}) c JOIN action_log a ON a.player_id = c.id AND a.ok AND a.type = ANY($1)`,
      s.id === "hit" ? [] : [s.types],
    );
    steps.push({ id: s.id, name: s.name, ever: Number(r?.ever ?? 0), hour: Number(r?.hour ?? 0) });
  }
  // the comebacks: any action after the first hour / on the next day (24–48 h) / a week later (7–8 days)
  const ret = await db.query<{ any: number; after1h: number; d1: number; d7: number; median_min: number | null; actions_h1: number | null }>(
    `WITH c AS (${cohort}),
     s AS (SELECT c.id, c.created_at, COUNT(a.id) AS n,
             BOOL_OR(a.at >= c.created_at + interval '1 hour') AS after1h,
             BOOL_OR(a.at >= c.created_at + interval '24 hours' AND a.at < c.created_at + interval '48 hours') AS d1,
             BOOL_OR(a.at >= c.created_at + interval '7 days' AND a.at < c.created_at + interval '8 days') AS d7,
             EXTRACT(EPOCH FROM MAX(a.at) FILTER (WHERE a.at < c.created_at + interval '24 hours') - c.created_at) / 60 AS first_day_min,
             COUNT(a.id) FILTER (WHERE a.at < c.created_at + interval '1 hour') AS h1
           FROM c LEFT JOIN action_log a ON a.player_id = c.id AND a.ok GROUP BY c.id, c.created_at)
     SELECT COUNT(*) FILTER (WHERE n > 0)::int AS any, COUNT(*) FILTER (WHERE after1h)::int AS after1h,
            COUNT(*) FILTER (WHERE d1 AND created_at < now() - interval '48 hours')::int AS d1,
            COUNT(*) FILTER (WHERE d7 AND created_at < now() - interval '8 days')::int AS d7,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY first_day_min) FILTER (WHERE first_day_min IS NOT NULL) AS median_min,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY h1) AS actions_h1
     FROM s`,
  );
  // where the ones who did not come back after the first hour stopped: their last action
  const last = await db.query<{ type: string; n: number }>(
    `WITH c AS (${cohort}),
     q AS (SELECT c.id FROM c WHERE c.created_at < now() - interval '2 hours'
             AND NOT EXISTS (SELECT 1 FROM action_log a WHERE a.player_id = c.id AND a.at >= c.created_at + interval '1 hour')),
     l AS (SELECT DISTINCT ON (a.player_id) a.player_id, a.type FROM q JOIN action_log a ON a.player_id = q.id ORDER BY a.player_id, a.id DESC)
     SELECT COALESCE(l.type, '— ничего не сделал') AS type, COUNT(*)::int AS n FROM q LEFT JOIN l ON l.player_id = q.id GROUP BY 1 ORDER BY 2 DESC LIMIT 12`,
  );
  const r = ret[0];
  return {
    days: d, players: Number(tot?.n ?? 0), old48h: Number(tot?.old24 ?? 0), old8d: Number(tot?.old7d ?? 0),
    acted: Number(r?.any ?? 0), after1h: Number(r?.after1h ?? 0), day1: Number(r?.d1 ?? 0), day7: Number(r?.d7 ?? 0),
    medianFirstDayMin: r?.median_min == null ? null : Math.round(Number(r.median_min)), medianActionsH1: r?.actions_h1 == null ? null : Math.round(Number(r.actions_h1)),
    steps, lastBeforeQuit: last.map((x) => ({ type: x.type, n: Number(x.n) })),
  };
}

/*
 * «Слежка» (the user 2026-11-29): who plays like a script — the activity of the last 24 hours by hours (a person sleeps:
 * 18+ hours a day or 12+ hours in a row without a gap look like a bot) — and who farms too fast: the top of what came in
 * over the last 24 hours, per resource, with a flag on those far above the usual.
 */
const WATCH_HOURS = { many: 18, run: 12 };
export async function watchActivity(db: Db) {
  const rows = await db.query<{ id: number; display_name: string; username: string | null; photo_url: string | null; banned: boolean; actions: number; hours: number[] }>(
    `SELECT p.id, p.display_name, p.username, p.photo_url, p.banned_at IS NOT NULL AS banned, COUNT(*)::int AS actions,
       ARRAY_AGG(DISTINCT FLOOR(EXTRACT(EPOCH FROM now() - a.at) / 3600)::int) AS hours
     FROM action_log a JOIN players p ON p.id = a.player_id
     WHERE a.ok AND a.at > now() - interval '24 hours'
     GROUP BY p.id, p.display_name, p.username, p.photo_url, p.banned_at`);
  const out = rows.map((r) => {
    const hs = [...new Set((r.hours ?? []).map(Number))].filter((h) => h >= 0 && h < 24).sort((a, b) => a - b);
    // the longest run of hours in a row with something done
    let run = 0, best = 0, prev = -2;
    for (const h of hs) { run = h === prev + 1 ? run + 1 : 1; best = Math.max(best, run); prev = h; }
    // the 24 hours as a strip, the oldest first: 1 — something done in that hour
    const strip = Array.from({ length: 24 }, (_, i) => (hs.includes(23 - i) ? 1 : 0)).join("");
    return { id: Number(r.id), display_name: r.display_name, username: r.username, photo_url: r.photo_url, banned: r.banned, actions: Number(r.actions), hours: hs.length, run: best, strip,
      flag: hs.length >= WATCH_HOURS.many || best >= WATCH_HOURS.run };
  });
  out.sort((a, b) => Number(b.flag) - Number(a.flag) || b.hours - a.hours || b.run - a.run || b.actions - a.actions);
  return { rows: out.slice(0, 100), limits: WATCH_HOURS };
}

/** the resources of the farm top: the currencies, then the weapons and the craft parts all together */
export const FARM_KEYS = ["xp", "RUB", "PAP", "TOOTH", "TOKEN", "GOLD", "weapons", "parts"] as const;
export async function farmTop(db: Db, key: (typeof FARM_KEYS)[number], hours = 24) {
  const h = Math.min(168, Math.max(1, Math.round(hours)));
  const filter = key === "weapons" ? `l.kind='item' AND l.key IN ('keyboard','gpu','rug-pull-gun')`
    : key === "parts" ? `l.kind='item' AND l.key LIKE 'part-%'`
    : key === "xp" ? `l.kind='xp'`
    : `l.kind='currency' AND l.key = '${key}'`;
  const rows = await db.query<{ id: number; display_name: string; username: string | null; photo_url: string | null; banned: boolean; got: string; times: number; first_at: Date; last_at: Date }>(
    `SELECT p.id, p.display_name, p.username, p.photo_url, p.banned_at IS NOT NULL AS banned, SUM(l.delta) AS got, COUNT(*)::int AS times,
       MIN(l.created_at) AS first_at, MAX(l.created_at) AS last_at
     FROM ledger l JOIN players p ON p.id = l.player_id
     WHERE ${filter} AND l.delta > 0 AND l.created_at > now() - make_interval(hours => $1)
       AND l.reason NOT LIKE 'admin%'
     GROUP BY p.id, p.display_name, p.username, p.photo_url, p.banned_at ORDER BY SUM(l.delta) DESC LIMIT 100`, [h]);
  const got = rows.map((r) => Number(r.got)).sort((a, b) => a - b);
  // «far above the usual»: 5× the median of those who got any (and not a tiny amount), the top 3 % at least
  const median = got.length ? got[Math.floor(got.length / 2)] : 0;
  const out = rows.map((r) => {
    const g = Number(r.got);
    const span = Math.max(1, (new Date(r.last_at).getTime() - new Date(r.first_at).getTime()) / 3_600_000);
    return { id: Number(r.id), display_name: r.display_name, username: r.username, photo_url: r.photo_url, banned: r.banned, got: g, times: Number(r.times), perHour: Math.round(g / span),
      flag: got.length >= 5 && g >= median * 5 && g > 0 };
  });
  // the biggest sources of it in the window (what it was farmed with)
  const by = await db.query<{ reason: string; got: string }>(
    `SELECT regexp_replace(l.reason, '^([^:]+(:[^:]+)?).*$', '\\1') AS reason, SUM(l.delta) AS got FROM ledger l
     WHERE ${filter} AND l.delta > 0 AND l.created_at > now() - make_interval(hours => $1) AND l.reason NOT LIKE 'admin%' GROUP BY 1 ORDER BY 2 DESC LIMIT 12`, [h]);
  return { rows: out, median, hours: h, sources: by.map((x) => ({ reason: x.reason, got: Number(x.got) })) };
}
/** one player's whole take of the window: every resource that came in, and from where */
export async function farmPlayer(db: Db, pid: number, hours = 24) {
  const h = Math.min(168, Math.max(1, Math.round(hours)));
  const rows = await db.query<{ kind: string; key: string; reason: string; got: string; times: number }>(
    `SELECT kind, key, regexp_replace(reason, '^([^:]+(:[^:]+)?).*$', '\\1') AS reason, SUM(delta) AS got, COUNT(*)::int AS times FROM ledger
     WHERE player_id=$1 AND delta > 0 AND kind IN ('currency','item','xp') AND created_at > now() - make_interval(hours => $2)
     GROUP BY 1, 2, 3 ORDER BY 1, 2, 4 DESC`, [pid, h]);
  const [p] = await db.query<{ display_name: string }>("SELECT display_name FROM players WHERE id=$1", [pid]);
  return { name: p?.display_name, rows: rows.map((r) => ({ kind: r.kind, key: r.key, reason: r.reason, got: Number(r.got), times: Number(r.times) })), hours: h };
}
