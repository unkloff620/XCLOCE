import { CRAFT_PARTS } from "../../content/craft.ts";
import { GameError, type Queryable } from "../db.ts";
import { grantReward, type Ctx } from "../core.ts";
import { ACHIEVEMENTS, achievementById, type AchStat } from "../../content/achievements.ts";
import type { Config } from "../config.ts";
import { bossById, bossOpen } from "../../content/bosses.ts";
import { slotLevel } from "../../content/slots.ts";
import { fortuneLevel } from "../../content/fortune.ts";
import { pokerLevel, zonkXpLevel } from "../../content/games.ts";
import { clanLevelInfo } from "../../content/clans.ts";
import { countersOf } from "./counters.ts";
import { CRAFT_BOXES, craftBonusOf } from "../../content/craft.ts";
import { unshavenDays } from "../../content/home.ts";
import { talentsForDamage } from "../../content/talents.ts";
import { TATTOO_SETS, tattooSetOf } from "../../content/tattoos.ts";

/** per-boss badges count only while the boss is in the game */
/** (an event boss's positions stay always: his wins are kept between the events) */
const live = (cfg: Config) => ACHIEVEMENTS.filter((a) => !a.boss || (bossById(a.boss) && (bossById(a.boss)!.event || bossOpen(bossById(a.boss)!, cfg.bossOpen))));

/** Everything the badges measure, read from what the game already stores. */
export async function statsFor(q: Queryable, pid: number, _cfg?: Config): Promise<Record<AchStat, number>> {
  const [r] = await q.query<Record<string, number | null>>(
    `SELECT
       (SELECT COALESCE(SUM(hits), 0) FROM boss_damage WHERE player_id=$1)::bigint AS hits,
       (SELECT COALESCE(total_damage, 0) FROM player_stats WHERE player_id=$1)::bigint AS damage,
       (SELECT COUNT(*) FROM fights WHERE player_id=$1 AND status='won')::int AS wins,
       (SELECT COUNT(*) FROM fights WHERE player_id=$1 AND status='won' AND solo)::int AS solo_wins,
       (SELECT COUNT(*) FROM fights WHERE killer_id=$1 AND player_id=$1)::int AS kills,
       (SELECT COUNT(*) FROM location_claims WHERE player_id=$1)::int AS locations,
       (SELECT COALESCE(tasks_done, 0) FROM player_stats WHERE player_id=$1)::int AS tasks,
       (SELECT COALESCE(yard_found, 0) FROM player_stats WHERE player_id=$1)::int AS yard,
       (SELECT COALESCE(best_streak, 0) FROM daily_login WHERE player_id=$1)::int AS best_streak,
       (SELECT xp FROM players WHERE id=$1)::bigint AS xp,
       (SELECT COUNT(*) FROM daily_quests WHERE player_id=$1 AND chest IS NOT NULL)::int AS chests,
       (SELECT COUNT(*) FROM week_results WHERE player_id=$1)::int AS weekly_top`,
    [pid],
  );
  const n = (k: string) => Number(r?.[k] ?? 0);
  // solo wins over each boss ("solo:<boss id>")
  const solo = await q.query<{ boss_id: string; n: number }>(
    "SELECT boss_id, COUNT(*)::int AS n FROM fights WHERE player_id=$1 AND status='won' AND solo GROUP BY boss_id",
    [pid],
  );
  // wins over each boss ("win:<boss id>"): the same counter as the boss page and the medal (boss_damage.wins, counted
  // when the win's reward is taken)
  const wins = await q.query<{ boss_id: string; n: number }>(
    "SELECT boss_id, wins AS n FROM boss_damage WHERE player_id=$1 AND wins > 0",
    [pid],
  );
  // sets of stashes collected ("stashsets:<n>")
  const sets = await q.query<{ set_n: number; count: number }>("SELECT set_n, count FROM stash_sets WHERE player_id=$1", [pid]);
  const stash = Object.fromEntries(sets.map((r) => [`stashsets:${r.set_n}`, Number(r.count)]));
  // the second set: modes, money, mini games, clans, the social side (what is not stored elsewhere: player_counters)
  const [x] = await q.query<Record<string, number | null>>(
    `SELECT
       (SELECT COALESCE(MAX(my_damage), 0) FROM fights WHERE player_id=$1)::bigint AS best_fight,
       (SELECT COALESCE(MAX(my_damage), 0) FROM fights WHERE player_id=$1 AND status='active')::bigint AS fight_now,
       (SELECT COUNT(*) FROM fights WHERE player_id=$1 AND status='won' AND mode='blat')::int AS wins_blat,
       (SELECT COUNT(*) FROM fights WHERE player_id=$1 AND status='won' AND mode='avtor')::int AS wins_avtor,
       (SELECT COUNT(DISTINCT boss_id) FROM fights WHERE player_id=$1 AND status='won')::int AS bosses,
       (SELECT COALESCE(SUM(amount) FILTER (WHERE currency='RUB'), 0) FROM wallets WHERE player_id=$1)::bigint AS have_rub,
       (SELECT COALESCE(SUM(amount) FILTER (WHERE currency='USD'), 0) FROM wallets WHERE player_id=$1)::bigint AS have_usd,
       (SELECT COALESCE(SUM(amount) FILTER (WHERE currency='SOL'), 0) FROM wallets WHERE player_id=$1)::bigint AS have_sol,
       (SELECT COALESCE(SUM(amount) FILTER (WHERE currency='BTC'), 0) FROM wallets WHERE player_id=$1)::bigint AS have_btc,
       (SELECT COUNT(*) FROM slot_spins WHERE player_id=$1)::int AS slot_spins,
       (SELECT COUNT(*) FROM slot_spins WHERE player_id=$1 AND outcome='jackpot')::int AS slot_777,
       (SELECT COALESCE(slot_xp, 0) FROM players WHERE id=$1)::int AS slot_xp,
       (SELECT COALESCE(poker_xp, 0) FROM players WHERE id=$1)::int AS poker_xp,
       (SELECT COALESCE((SELECT xp FROM fortune_players WHERE player_id=$1), 0))::int AS fortune_xp,
       (SELECT COALESCE((SELECT cups_played FROM fortune_players WHERE player_id=$1), 0))::int AS fortune_cups,
       (SELECT COALESCE((SELECT jackpots FROM fortune_players WHERE player_id=$1), 0))::int AS fortune_jackpots,
       (SELECT COUNT(*) FROM games WHERE player_id=$1 AND kind='zonk' AND status='done')::int AS zonk_games,
       (SELECT COALESCE(MAX((result->>'points')::int), 0) FROM games WHERE player_id=$1 AND kind='zonk' AND status='done' AND result->>'outcome' IS DISTINCT FROM 'gave_up' AND result->>'points' ~ '^[0-9]+$')::int AS zonk_best,
       (SELECT COUNT(*) FROM duels WHERE winner_id=$1 AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS zonk_duels,
       (SELECT COUNT(DISTINCT result->>'outcome') FROM games WHERE player_id=$1 AND kind='poker' AND status='done' AND result->>'outcome' IS NOT NULL AND result->>'outcome' <> 'high')::int AS poker_hands,
       (SELECT FLOOR(EXTRACT(EPOCH FROM (now() - joined_at)) / 86400) FROM clan_members WHERE player_id=$1)::int AS clan_days,
       (SELECT COUNT(*) FROM clan_boss_hits h JOIN clan_boss b ON b.clan_id = h.clan_id AND b.week = h.week WHERE h.player_id=$1 AND h.damage > 0 AND b.killed_at IS NOT NULL)::int AS clan_bosses,
       (SELECT COUNT(*) FROM social_log WHERE from_id=$1 AND kind='spit' AND at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS spits,
       (SELECT COUNT(*) FROM social_log WHERE from_id=$1 AND kind='fight' AND at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS raids,
       (SELECT COALESCE((SELECT n FROM player_biceps WHERE player_id=$1), 0))::int AS nishtyaks,
       (SELECT COUNT(*) FROM social_log WHERE from_id=$1 AND kind='pump' AND at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS pumps,
       (SELECT COUNT(*) FROM social_log WHERE from_id=$1 AND kind='fight' AND won IS TRUE AND at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS raids_won,
       (SELECT COUNT(*) FROM social_log WHERE to_id=$1 AND kind='fight' AND won IS FALSE AND at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS raids_held,
       (SELECT COALESCE(SUM(delta) FILTER (WHERE key LIKE 'craft-%'), 0) FROM ledger WHERE player_id=$1 AND kind='craft' AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS craft1,
       (SELECT COALESCE(SUM(delta) FILTER (WHERE key LIKE 'craft2-%'), 0) FROM ledger WHERE player_id=$1 AND kind='craft' AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS craft2,
       (SELECT COALESCE(SUM(delta) FILTER (WHERE key LIKE 'craft3-%'), 0) FROM ledger WHERE player_id=$1 AND kind='craft' AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::int AS craft3,
       (SELECT COALESCE(craft_boxes, 0) FROM players WHERE id=$1)::int AS craft_boxes,
       (SELECT COUNT(*) FROM player_craft_box WHERE player_id=$1 AND slot < 6)::int AS craft_left,
       (SELECT COUNT(*) FROM player_craft_box WHERE player_id=$1 AND slot >= 6)::int AS craft_right,
       (SELECT COALESCE(SUM(delta), 0) FROM ledger WHERE player_id=$1 AND kind='item' AND delta > 0 AND key LIKE 'part-%' AND reason NOT LIKE 'craft-%' AND reason NOT LIKE 'gift-from%' AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz))::bigint AS parts`,
    [pid],
  );
  const m = (k: string) => Math.max(0, Number(x?.[k] ?? 0));
  const c = await countersOf(q, pid);
  // the third set: things collected (the ledger keeps every gain), fast kills, locations by day and night, business,
  // poker hands, zonk combinations (counters), the talents the damage gave
  const got = await q.query<{ key: string; n: number }>(
    "SELECT key, SUM(delta)::bigint AS n FROM ledger WHERE player_id=$1 AND kind='item' AND delta > 0 AND key = ANY($2) AND created_at >= COALESCE((SELECT progress_reset_at FROM players WHERE id=$1), '-infinity'::timestamptz) GROUP BY key",
    [pid, ["poker-sticker", "keycap", ...CRAFT_PARTS.map((x) => x.id)]],
  );
  // every master's path walked to the end ("master:<id>")
  const masters = await q.query<{ master_id: string; runs: number }>("SELECT master_id, runs FROM master_progress WHERE player_id=$1", [pid]);
  // the weapons' series count what is on hand now, not all ever got (the user 2026-11-22)
  const held = await q.query<{ key: string; n: number }>(
    "SELECT item_id AS key, qty::bigint AS n FROM inventory WHERE player_id=$1 AND item_id = ANY($2)", [pid, ["rug-pull-gun", "gpu", "keyboard"]]);
  got.push(...held);
  // wins over each boss not in a solo fight ("team:<boss>")
  const team = await q.query<{ boss_id: string; n: number }>(
    "SELECT boss_id, COUNT(*)::int AS n FROM fights WHERE player_id=$1 AND status='won' AND NOT solo GROUP BY boss_id", [pid]);
  // the money saved up: what is in the wallet now ("have:<currency>"); and every gain counted ("earn:<currency>")
  const have = await q.query<{ key: string; n: number }>("SELECT currency AS key, SUM(amount)::bigint AS n FROM wallets WHERE player_id=$1 GROUP BY currency", [pid]);
  const earn = await q.query<{ key: string; n: number }>(
    "SELECT key, SUM(delta)::bigint AS n FROM ledger WHERE player_id=$1 AND kind='currency' AND delta > 0 AND key = ANY($2) GROUP BY key",
    [pid, ["PAP", "RUB", "TOKEN", "TOOTH", "GOLD"]]);
  // every thing made in the craft ("craft:<item id>")
  const made = await q.query<{ key: string; n: number }>("SELECT key, SUM(delta)::int AS n FROM ledger WHERE player_id=$1 AND kind='craft' AND delta > 0 GROUP BY key", [pid]);
  // the yards captured whole with the clan (a flag for the whole yard: reason raid_yard:<yard>) ("raidyard:<yard>")
  const yards = await q.query<{ yard: string; n: number }>(
    "SELECT substr(reason, 11) AS yard, COUNT(*)::int AS n FROM ledger WHERE player_id=$1 AND kind='item' AND delta > 0 AND reason LIKE 'raid_yard:%' GROUP BY 1", [pid]);
  const [cl] = await q.query<{ xp: number | null; sent: number; zonk_xp: number }>(
    `SELECT (SELECT c.raid_xp FROM clan_members m JOIN clans c ON c.id = m.clan_id WHERE m.player_id=$1)::bigint AS xp,
            (SELECT COALESCE(SUM(qty), 0) FROM stash_gifts WHERE from_id=$1)::int AS sent,
            (SELECT COALESCE(zonk_xp, 0) FROM players WHERE id=$1)::bigint AS zonk_xp`, [pid]);
  const fast = await q.query<{ boss_id: string; n: number }>(
    `SELECT boss_id, COUNT(*)::int AS n FROM fights WHERE player_id=$1 AND status='won' AND ended_at IS NOT NULL
       AND ended_at - started_at <= interval '1 hour' GROUP BY boss_id`,
    [pid],
  );
  const locs = await q.query<{ location_id: string; n: number }>("SELECT location_id, COUNT(*)::int AS n FROM location_claims WHERE player_id=$1 GROUP BY location_id", [pid]);
  const biz = await q.query<{ location_id: string }>("SELECT location_id FROM location_business WHERE player_id=$1 AND (since IS NOT NULL OR lv_rep > 0 OR lv_rub > 0)", [pid]);
  const hands = await q.query<{ hand: string; n: number }>(
    "SELECT result->>'outcome' AS hand, COUNT(*)::int AS n FROM games WHERE player_id=$1 AND kind='poker' AND status='done' AND result->>'outcome' IS NOT NULL GROUP BY 1",
    [pid],
  );
  const slots = await q.query<{ outcome: string; n: number }>("SELECT outcome, COUNT(*)::int AS n FROM slot_spins WHERE player_id=$1 GROUP BY outcome", [pid]);
  // the tattoo pieces owned, by set ("tatset:<set id>")
  const ink = await q.query<{ item_id: string }>("SELECT item_id FROM inventory WHERE player_id=$1 AND qty > 0 AND item_id LIKE 'tat-%'", [pid]);
  const tat: Record<string, number> = Object.fromEntries(TATTOO_SETS.map((s) => [`tatset:${s.id}`, 0]));
  for (const r of ink) { const s = tattooSetOf(r.item_id); if (s) tat[`tatset:${s.id}`] += 1; }
  const third: Record<string, number> = {
    ...tat,
    ...Object.fromEntries(slots.map((r) => [`slot:${r.outcome}`, Number(r.n)])),
    ...Object.fromEntries(got.map((r) => [`got:${r.key}`, Number(r.n)])),
    ...Object.fromEntries(team.map((r) => [`team:${r.boss_id}`, Number(r.n)])),
    ...Object.fromEntries(earn.map((r) => [`earn:${r.key}`, Number(r.n)])),
    ...Object.fromEntries(have.map((r) => [`have:${r.key}`, Number(r.n)])),
    ...Object.fromEntries(made.map((r) => [`craft:${r.key}`, Number(r.n)])),
    ...Object.fromEntries(yards.map((r) => [`raidyard:${r.yard}`, Number(r.n)])),
    clanLevel: cl?.xp == null ? 0 : clanLevelInfo(Number(cl.xp)).level,
    giftsSent: Number(cl?.sent ?? 0),
    zonkLevel: zonkXpLevel(Number(cl?.zonk_xp ?? 0)).level,
    clanLeft: Math.min(1, c.clanLeft ?? 0),
    ...Object.fromEntries(fast.map((r) => [`fast:${r.boss_id}`, Number(r.n)])),
    ...Object.fromEntries(locs.map((r) => [r.location_id.startsWith("night:") ? `locn:${r.location_id.slice(6)}` : `loc:${r.location_id}`, Number(r.n)])),
    ...Object.fromEntries(biz.map((r) => [`biz:${r.location_id}`, 1])),
    ...Object.fromEntries(hands.map((r) => [`poker:${r.hand}`, Number(r.n)])),
    ...Object.fromEntries(Object.entries(c).filter(([k]) => k.startsWith("zonk:") || k.startsWith("combo:") || k.startsWith("heist:")).map(([k, v]) => [k, v])),
    ...Object.fromEntries(masters.map((r) => [`master:${r.master_id}`, Number(r.runs)])),
    talents: talentsForDamage(Number(r?.damage ?? 0)),
    bjBestBet: c.bjBestBet ?? 0,
    pigeons: c.pigeons ?? 0,
  };
  const second = {
    bestFight: m("best_fight"), fightNow: m("fight_now"), winsBlat: m("wins_blat"), winsAvtor: m("wins_avtor"), bossesBeaten: m("bosses"),
    exchanges: c.exchanges ?? 0, spentRUB: c.spentRUB ?? 0, spentUSD: c.spentUSD ?? 0,
    haveRUB: m("have_rub"), haveUSD: m("have_usd"), haveSOL: m("have_sol"), haveBTC: m("have_btc"),
    slotSpins: m("slot_spins"), slot777: m("slot_777"), slotLevel: slotLevel(m("slot_xp")).level,
    upgWins: c.upgWins ?? 0, upgLowWins: c.upgLowWins ?? 0, upgStreak: c.upgStreak ?? 0,
    zonkGames: m("zonk_games"), zonkBest: m("zonk_best"), zonkDuels: m("zonk_duels"),
    pokerHands: m("poker_hands"), pokerLevel: pokerLevel(m("poker_xp")).level,
    fortuneLevel: fortuneLevel(m("fortune_xp")).level, fortuneCups: m("fortune_cups"), fortuneJackpots: m("fortune_jackpots"),
    bjBlackjacks: c.bjBlackjacks ?? 0, bjWins: c.bjWins ?? 0,
    clanDays: m("clan_days"), clanBosses: m("clan_bosses"), clanCreated: Math.min(1, c.clanCreated ?? 0),
    spits: m("spits"), raids: m("raids"), nishtyaks: m("nishtyaks"),
    pumps: m("pumps"), raidsWon: m("raids_won"), raidsHeld: m("raids_held"),
    craft1: m("craft1"), craft2: m("craft2"), craft3: m("craft3"), craftBoxes: m("craft_boxes"),
    craftLeft: m("craft_left") >= 6 ? 1 : 0, craftRight: m("craft_right") >= 6 ? 1 : 0, parts: m("parts"),
  };
  // «Крутизна» of what lies in the craft stash now
  const craftStash: (string | null)[] = Array(CRAFT_BOXES).fill(null);
  for (const r of await q.query<{ slot: number; item_id: string }>("SELECT slot, item_id FROM player_craft_box WHERE player_id=$1", [pid])) if (r.slot >= 0 && r.slot < CRAFT_BOXES) craftStash[r.slot] = r.item_id;
  const craftPower = craftBonusOf(craftStash).power;
  // the beard: shaves, and the longest unshaven run (the current one counts too)
  const [bd] = await q.query<{ shaves: number; beard_best: number; shaved_at: Date }>("SELECT shaves, beard_best, shaved_at FROM players WHERE id=$1", [pid]);
  const unshaven = Math.max(Number(bd?.beard_best ?? 0), bd?.shaved_at ? unshavenDays(new Date(bd.shaved_at).getTime(), Date.now()) : 0);
  const shaves = Number(bd?.shaves ?? 0);
  return {
    craftPower, unshaven, shaves,
    ...third,
    ...second,
    ...stash,
    ...Object.fromEntries(solo.map((x) => [`solo:${x.boss_id}`, Number(x.n)])),
    ...Object.fromEntries(wins.map((x) => [`win:${x.boss_id}`, Number(x.n)])),
    authority: n("xp"), hits: n("hits"), damage: n("damage"), wins: n("wins"), soloWins: n("solo_wins"), kills: n("kills"), locations: n("locations"), tasks: n("tasks"),
    yard: n("yard"), bestStreak: n("best_streak"), chests: n("chests"), weeklyTop: n("weekly_top"),
  };
}

export async function achievementsView(q: Queryable, pid: number, cfg: Config) {
  const stats = await statsFor(q, pid, cfg);
  const got = new Map(
    (await q.query<{ id: string; claimed_at: Date }>("SELECT id, claimed_at FROM achievements WHERE player_id=$1", [pid])).map((x) => [x.id, new Date(x.claimed_at).getTime()]),
  );
  return live(cfg).map((a) => {
    const done = (stats[a.stat] ?? 0) >= a.target;
    // «Урон»: not reached yet — the bar shows this fight's damage (it burns when the fight ends)
    const progress = done ? a.target : Math.min(a.target, stats[a.live ?? a.stat] ?? 0);
    return { id: a.id, progress, target: a.target, done, claimed: got.has(a.id), at: got.get(a.id) ?? null };
  });
}

/** Number of badges reached but not collected yet (the dot on the profile button). */
export async function achievementsReady(q: Queryable, pid: number, cfg: Config): Promise<number> {
  return (await achievementsReadyIds(q, pid, cfg)).length;
}
/** the reached, not collected achievements (the client shows a notice for each new one) */
export async function achievementsReadyIds(q: Queryable, pid: number, cfg: Config): Promise<string[]> {
  return (await achievementsView(q, pid, cfg)).filter((a) => a.done && !a.claimed).map((a) => a.id);
}

export async function claimAchievement(ctx: Ctx, id: string) {
  const def = achievementById(id);
  if (!def) throw new GameError("bad_achievement", "Такого достижения нет");
  const stats = await statsFor(ctx.q, ctx.pid, ctx.cfg);
  if ((stats[def.stat] ?? 0) < def.target) throw new GameError("achievement_not_done", "Достижение ещё не получено");
  const ins = await ctx.q.query("INSERT INTO achievements (player_id, id, claimed_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [ctx.pid, id, new Date(ctx.now)]);
  if (!ins.length) throw new GameError("achievement_taken", "Награда за достижение уже получена");
  return { id, reward: await grantReward(ctx, def.reward, `ach:${id}`) };
}

/** Everything reached and not collected yet, at once: the points add up (one grant). */
export async function claimAllAchievements(ctx: Ctx) {
  const view = await achievementsView(ctx.q, ctx.pid, ctx.cfg);
  const ids = view.filter((a) => a.done && !a.claimed).map((a) => a.id);
  if (!ids.length) throw new GameError("achievement_none", "Забирать пока нечего");
  let points = 0;
  const taken: string[] = [];
  for (const id of ids) {
    const def = achievementById(id);
    if (!def) continue;
    const ins = await ctx.q.query("INSERT INTO achievements (player_id, id, claimed_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [ctx.pid, id, new Date(ctx.now)]);
    if (!ins.length) continue;
    taken.push(id);
    points += def.reward.achPoints ?? 0;
  }
  const reward = await grantReward(ctx, { achPoints: points }, "ach:all");
  return { ids: taken, reward };
}

/**
 * Achievements count by themselves (the user 2026-11-21): everything reached goes to the «Личное дело» at once, its
 * points with it — run with every game state. Returns the ones just taken (the client announces them).
 */
export async function autoClaimAchievements(ctx: Ctx): Promise<string[]> {
  const view = await achievementsView(ctx.q, ctx.pid, ctx.cfg);
  const ids = view.filter((a) => a.done && !a.claimed).map((a) => a.id);
  if (!ids.length) return [];
  let points = 0;
  const taken: string[] = [];
  for (const id of ids) {
    const def = achievementById(id);
    if (!def) continue;
    const ins = await ctx.q.query("INSERT INTO achievements (player_id, id, claimed_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id", [ctx.pid, id, new Date(ctx.now)]);
    if (!ins.length) continue;
    taken.push(id);
    points += def.reward.achPoints ?? 0;
  }
  if (points > 0) await ctx.q.query("UPDATE players SET ach_points = ach_points + $2 WHERE id=$1", [ctx.pid, points]);
  return taken;
}
