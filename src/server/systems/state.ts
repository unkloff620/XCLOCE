import { talentDamageOf } from "./talent-progress.ts";
import { every, MEMO_OFF } from "../memo.ts";
import { fightSlots } from "../../content/fight-slots.ts";
import { myBoost } from "./shodnyak.ts";
import { newbieView } from "./newbie.ts";
import { tosyaView } from "./tosya.ts";
import { heistView } from "./heist.ts";
import { autosView } from "./autos.ts";
import { fortuneOn, isAdminPlayer } from "./fortune.ts";
import { monthlyView } from "./monthly.ts";
import { GameError, type Queryable } from "../db.ts";
import { balances, energyCfgOf, energyNow, gainsDay, moscowDay, weekKey, type Ctx, type PlayerRow } from "../core.ts";
import { CURRENCIES, type Currency } from "../../content/currencies.ts";
import { itemById } from "../../content/items.ts";
import { fightHp, settleMyFight, settleMyWins, unlockedItems, weaponHitDamage } from "./combat.ts";
import { dealerBonus, inventoryView } from "./shop.ts";
import { yardSync } from "./yard.ts";
import { levelFromXp } from "../../content/levels.ts";
import { OPEN_BOSSES } from "../../content/bosses.ts";
import { WEAPONS } from "../../content/items.ts";
import { LOCATIONS } from "../../content/locations.ts";
import { normalizeLook, beardLevel, unshavenDays } from "../../content/home.ts";
import { touchActivity } from "../players.ts";
import { dailyView } from "./daily.ts";
import { renameView, slotsView } from "./extras.ts";
import { gamesView, pokerView, upgradedView, upgradeSpinsView } from "./games.ts";
import { bjInviteCount, invitesFor } from "./blackjack.ts";
import { requestsView } from "./clans.ts";
import { homeView, weaponTalents } from "./home.ts";
import { talentsSpent } from "../../content/talents.ts";
import { tasksHint } from "./locations.ts";
import { questsView } from "./quests.ts";
import { notifyView, scheduleEnergy } from "./notify.ts";
import { framesFor, prizesView, settleWeeks } from "./rating.ts";
import { vanView } from "./van.ts";
import { pigeonsView, settleGameWeeks, settleZonkDay } from "./minigame-extras.ts";
import { casesView, setBonuses } from "./collection.ts";
import { acidView, stashBoostView, craftBoxes, craftBoxesBought, craftPresets, dealerView } from "./craft.ts";
import { clanBossView } from "./clan-boss.ts";
import { duelsView, expireDuels } from "./duels.ts";
import { newsView, notesView, socialView } from "./social.ts";
import { friendRequestsIn, friendState } from "./friends.ts";
import { achievementsReady, achievementsView, autoClaimAchievements } from "./achievements.ts";
import { achBoxView } from "./achbox.ts";
import { giftsLeft, giftsReceived, stashWish } from "./swap.ts";
import { obshakView } from "./obshak.ts";
import { supportUnread } from "./support.ts";
import { toolboxDiscount } from "./craft.ts";
import { baulView } from "./baul.ts";

/** Everything the HUD and the always-visible parts of the game need. Runs inside the player's transaction. */
export async function gameState(ctx: Ctx) {
  await settleMyFight(ctx);
  await settleMyWins(ctx);
  const [p] = await ctx.q.query<PlayerRow>("SELECT * FROM players WHERE id=$1", [ctx.pid]);
  if (!p) throw new GameError("no_player", "Игрок не найден", 404);
  await touchActivity(ctx.q, ctx.pid, moscowDay(ctx.now), ctx.now);
  const ec = energyCfgOf(ctx.cfg, p);
  const e = energyNow(p.energy, new Date(p.energy_at).getTime(), ctx.now, ec);
  await scheduleEnergy(ctx, e.energy, e.at, ec.max);
  const lv = levelFromXp(p.xp, ctx.cfg.levels);
  const [app] = await ctx.q.query<{ equipped: Record<string, string> }>("SELECT equipped FROM appearance WHERE player_id=$1", [ctx.pid]);
  const home = await homeView(ctx.q, ctx.pid);
  const yard = await yardSync(ctx);
  const [fightRow] = await ctx.q.query<{ id: number; boss_id: string; hp_max: number; start_total: number; end_total: number | null; ends_at: Date; damage_total: number; my_damage: number; solo: boolean; mode: string }>(
    "SELECT f.id, f.boss_id, f.hp_max, f.start_total, f.end_total, f.ends_at, f.my_damage, f.solo, f.mode, b.damage_total FROM fights f JOIN bosses b ON b.id='_all' WHERE f.player_id=$1 AND f.status='active'",
    [ctx.pid],
  );
  // finished fights the player has not looked at yet → victory / defeat window on any screen
  const pending = await ctx.q.query<{ id: number; boss_id: string; status: string }>(
    "SELECT id, boss_id, status FROM fights WHERE player_id=$1 AND status <> 'active' AND seen = false ORDER BY id LIMIT 3",
    [ctx.pid],
  );
  const [clan] = p.clan_id ? await ctx.q.query<{ id: number; name: string; tag: string; emblem: string; color: string }>("SELECT id, name, tag, emblem, color FROM clans WHERE id=$1", [p.clan_id]) : [];
  return {
    now: ctx.now,
    player: {
      id: p.id, name: p.display_name, username: p.username, photo: p.photo_url, telegram: p.telegram_id !== null,
      xp: Number(p.xp), level: lv.level, levelXp: lv.into, levelNeed: lv.need,
      energy: e.energy, energyMax: ec.max, energyNextIn: e.nextIn, energyPeriodMs: ctx.cfg.energy.regenMin * 60_000,
      talents: Number((p as PlayerRow & { talents?: number }).talents ?? 0),
      talentAuto: !!(p as PlayerRow & { talent_auto?: boolean }).talent_auto,
      // the fight's six weapon cells (content/fight-slots.ts) and the clan boost (the panel's «Усиление»)
      fightSlots: fightSlots((p as PlayerRow & { fight_slots?: unknown }).fight_slots ?? null),
      boost: await myBoost(ctx.q, ctx.pid, ctx.now),
      // «Заначка»: the level-3 craft things' timed boost (the panel's «Усиление»)
      stashBoost: await stashBoostView(ctx.q, ctx.pid, ctx.now),
      acid: await acidView(ctx.q, ctx.pid, ctx.now),
      // the talent counter: boss damage of all time
      talentDamage: await talentDamageOf(ctx.q, ctx.pid),
    },
    /** weapon talents: weapon → branch → level */
    weaponTalents: await weaponTalents(ctx.q, ctx.pid),
    wallet: await balances(ctx.q, ctx.pid),
    inventory: await inventoryView(ctx.q, ctx.pid),
    cooldowns: Object.fromEntries(
      (await ctx.q.query<{ item_id: string; ready_at: Date }>("SELECT item_id, ready_at FROM cooldowns WHERE player_id=$1", [ctx.pid]))
        .map((c) => [c.item_id, new Date(c.ready_at).getTime()])
        .filter(([, t]) => (t as number) > ctx.now),
    ) as Record<string, number>,
    look: { equipped: app?.equipped ?? {}, room: home.room, body: home.body },
    home: { levels: home.levels, pieces: home.pieces, rooms: home.rooms, bonus: home.bonus, decor: home.decor, trophies: home.trophies },
    helpSeen: (p as PlayerRow & { help_seen?: string[] }).help_seen ?? [],
    unlocks: await unlockedItems(ctx.q, ctx.pid),
    yard: { count: yard.items.length, max: yard.max, nextAt: yard.nextAt },
    tasks: await tasksHint(ctx.q, ctx.pid),
    fight: fightRow
      ? { id: fightRow.id, bossId: fightRow.boss_id, hp: fightHp(fightRow, fightRow.damage_total), hpMax: fightRow.hp_max, endsAt: new Date(fightRow.ends_at).getTime(), myDamage: Number(fightRow.my_damage), solo: !!fightRow.solo, mode: fightRow.mode ?? "pacan" }
      : null,
    pending: pending.map((f) => ({ fightId: f.id, bossId: f.boss_id, status: f.status })),
    clan: clan ?? null,
    clanRequests: await requestsView(ctx.q, ctx.pid, p.clan_id ?? null),
    daily: await dailyView(ctx.q, ctx.pid, ctx.now, ctx.cfg),
    quests: await questsView(ctx.q, ctx.pid, ctx.now),
    /** «Календарь»: the month's tasks (null while the admin has not turned it on — the daily quests then) */
    monthly: await monthlyView(ctx.q, ctx.pid, ctx.now, ctx.cfg),
    notify: await notifyView(ctx.q, ctx.pid),
    prizes: await (async () => {
      // the global catch-ups: at most once a minute per server instance (server/memo.ts)
      if (MEMO_OFF || every("settle", 60_000, ctx.now)) {
        await settleWeeks(ctx.q, ctx.now);
        await settleGameWeeks(ctx.q, ctx.now);
        await settleZonkDay(ctx.q, ctx.now);
      }
      return prizesView(ctx.q, ctx.pid);
    })(),
    // achievements count by themselves: the ones just reached are taken now and announced (achievementsReadyIds)
    ...(await (async () => { const ids = await autoClaimAchievements(ctx); return { achievementsReady: 0, achievementsReadyIds: ids.slice(0, 60) }; })()),
    achBox: await achBoxView(ctx.q, ctx.pid),
    slots: await slotsView(ctx.q, ctx.pid, ctx.now, ctx.cfg),
    // game events going on now (banner + their effects); the admin's working boss tweaks are not announced
    events: ctx.cfg.events.filter((e) => !e.effects.silent),
    // the exchanger's working days and hours (the admin's schedule): the yard kiosk and the notice follow it
    exchangeSchedule: ctx.cfg.exchange.schedule,
    /** the last full wipe: a device that kept things from before forgets them (client/store.tsx) */
    wipeAt: ctx.cfg.wipeAt,
    // the event bosses in the game now (the admin panel, «Ивенты»)
    eventBosses: Object.entries(ctx.cfg.eventBosses).filter(([, on]) => on).map(([id]) => id),
    // the yard pigeons: when each place has a pigeon (ms); the server keeps them, so they do not come back on a reload
    pigeons: await pigeonsView(ctx.q, ctx.pid, ctx.now),
    // bosses in the game now (art + the admin's boss controls)
    openBosses: OPEN_BOSSES(ctx.cfg.bossOpen).map((b) => b.id),
    games: await gamesView(ctx.q, ctx.pid, ctx.now),
    upgraded: await upgradedView(ctx.q, ctx.pid),
    /** «Крафт»: the stash's cells (an item id or null) */
    craftBoxes: await craftBoxes(ctx.q, ctx.pid),
    craftPresets: await craftPresets(ctx.q, ctx.pid),
    /** «Крафт»: how many cells are opened (bought) */
    craftBoxesOpen: await craftBoxesBought(ctx.q, ctx.pid),
    /** the dealer in the garage: today's parts on sale */
    dealer: await dealerView(ctx.q, ctx.pid, ctx.now),
    tosya: await tosyaView(ctx.q, ctx.pid, ctx.cfg, ctx.now),
    heist: await heistView(ctx.q, ctx.pid, ctx.cfg, ctx.now),
    autos: await autosView(ctx.q, ctx.pid, ctx.now),
    /** «Колесо удачи»: the manhole in the back yard (the admins see it before the players) */
    fortune: { on: await fortuneOn(ctx.q, ctx.pid, ctx.cfg) },
    // «Барыга на газели»: the weekend van (content/van.ts)
    van: await vanView(ctx.q, ctx.pid, ctx.cfg, ctx.now),
    /** «Ходки» of the clans (the admins see them before the players) */
    raids: { on: ctx.cfg.raids.on || (await isAdminPlayer(ctx.q, ctx.pid, ctx.cfg)) },
    /** my fight for a building in «Ходки» going on now (the boss button leads there) */
    raidFight: await ctx.q.query<{ yard_id: string; building_id: string }>(
      "SELECT yard_id, building_id FROM raid_fights WHERE player_id=$1 AND status='active' AND (ends_at IS NULL OR ends_at > $2) LIMIT 1", [ctx.pid, new Date(ctx.now)])
      .then(([r]) => (r ? { yard: r.yard_id, building: r.building_id } : null)),
    newbie: await newbieView(ctx.q, ctx.pid, ctx.now),
    /** the talk at the exchange machine: today's talk done? the better rate it gave (until when) */
    dealerTalk: { talked: p.dealer_talk_day === moscowDay(ctx.now), ...(await dealerBonus(ctx.q, ctx.pid, ctx.now)) },
    upgradeSpins: await upgradeSpinsView(ctx.q, ctx.pid, ctx.now),
    poker: await pokerView(ctx.q, ctx.pid, ctx.now),
    // flat damage per weapon from the complete boss sets
    setBonus: await setBonuses(ctx.q, ctx.pid),
    clanBoss: await clanBossView(ctx.q, ctx.pid, ctx.now),
    // the stale duels of everybody: at most every 20 s per server instance
    duels: await (async () => { if (MEMO_OFF || every("duels", 20_000, ctx.now)) await expireDuels(ctx); return duelsView(ctx.q, ctx.pid); })(),
    bjInvites: await bjInviteCount(ctx.q, ctx.pid, ctx.now),
    bjInviteList: await invitesFor(ctx.q, ctx.pid, ctx.now),
    stashWish: await stashWish(ctx.q, ctx.pid),
    /** «Общак» (content/obshak.ts): the level, today's collecting and the needle's damage left */
    obshak: await obshakView(ctx.q, ctx.pid, ctx.now),
    /** «Поддержка»: the admin's answers not read yet */
    supportUnread: await supportUnread(ctx.q, ctx.pid),
    /** «Баул» (content/baul.ts): the level, the points, the free openings, the sets collected */
    baul: await baulView(ctx.q, ctx.pid, ctx.rng),
    /** «Строительный ящик»: the discount on the next spin, while it lasts */
    toolboxDisc: await toolboxDiscount(ctx.q, ctx.pid, ctx.now),
    stashGifts: await giftsReceived(ctx.q, ctx.pid),
    stashInbox: await giftsReceived(ctx.q, ctx.pid, true),
    notes: await notesView(ctx.q, ctx.pid, ctx.now),
    // friend requests waiting in «Сообщения» (systems/friends.ts)
    friendRequests: await friendRequestsIn(ctx.q, ctx.pid, ctx.now),
    stashSets: Object.fromEntries((await ctx.q.query<{ set_n: number; count: number }>("SELECT set_n, count FROM stash_sets WHERE player_id=$1", [ctx.pid])).map((r) => [r.set_n, Number(r.count)])) as Record<number, number>,
    rename: await renameView(ctx.q, ctx.pid, ctx.now, ctx.cfg),
    sell: ctx.cfg.sell,
  };
}

/**
 * «Боевые характеристики»: a weapon's hit now and how much it grew in the last 24 hours. The hit is written down once an
 * hour (player_weapon_dmg) when the player looks; the growth is against the last note a day old (or the oldest there is).
 */
async function weaponDay(q: Queryable, pid: number, list: { id: string; qty: number }[], now: number) {
  const hour = new Date(Math.floor(now / 3_600_000) * 3_600_000);
  const dayAgo = new Date(hour.getTime() - 24 * 3_600_000);
  const out: { id: string; qty: number; dmg: number; dmgDay: number }[] = [];
  for (const w of list) {
    const dmg = await weaponHitDamage(q, pid, w.id, now);
    await q.query("INSERT INTO player_weapon_dmg (player_id, hour, weapon_id, dmg) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING", [pid, hour, w.id, dmg]);
    const [old] = await q.query<{ dmg: number }>(
      `SELECT dmg FROM player_weapon_dmg WHERE player_id=$1 AND weapon_id=$2
       ORDER BY (hour <= $3) DESC, CASE WHEN hour <= $3 THEN -EXTRACT(EPOCH FROM hour) ELSE EXTRACT(EPOCH FROM hour) END LIMIT 1`,
      [pid, w.id, dayAgo]);
    out.push({ ...w, dmg, dmgDay: dmg - Number(old?.dmg ?? dmg) });
  }
  if (Math.random() < 0.05) await q.query("DELETE FROM player_weapon_dmg WHERE player_id=$1 AND hour < $2", [pid, new Date(dayAgo.getTime() - 24 * 3_600_000)]);
  return out;
}

export async function profileView(q: Queryable, viewer: number, pid: number, cfg: Ctx["cfg"], now = Date.now()) {
  const [p] = await q.query<PlayerRow & { last_day: string | null }>("SELECT * FROM players WHERE id=$1", [pid]);
  if (!p) throw new GameError("no_player", "Игрок не найден", 404);
  const [s] = await q.query<{ total_damage: number; weapons: Record<string, number>; task_steps: number; tasks_done: number; locations_done: number; yard_found: number; rewards_got: number }>(
    "SELECT * FROM player_stats WHERE player_id=$1",
    [pid],
  );
  const perBoss = await q.query<{ boss_id: string; damage: number; hits: number; wins: number }>("SELECT boss_id, damage, hits, wins FROM boss_damage WHERE player_id=$1", [pid]);
  const [fw] = await q.query<{ won: number; lost: number }>(
    "SELECT COUNT(*) FILTER (WHERE status='won')::int AS won, COUNT(*) FILTER (WHERE status='lost')::int AS lost FROM fights WHERE player_id=$1",
    [pid],
  );
  const [clears] = await q.query<{ n: number }>("SELECT COUNT(DISTINCT location_id)::int AS n FROM location_claims WHERE player_id=$1 AND location_id NOT LIKE 'night:%'", [pid]);
  const [clan] = p.clan_id ? await q.query<{ id: number; name: string; tag: string; emblem: string; color: string }>("SELECT id, name, tag, emblem, color FROM clans WHERE id=$1", [p.clan_id]) : [];
  const [app] = await q.query<{ equipped: Record<string, string>; body: unknown }>("SELECT equipped, body FROM appearance WHERE player_id=$1", [pid]);
  // weapons in stock (the free fist, mouse and candle are not counted)
  const stockIds = WEAPONS.filter((w) => w.weapon?.kind !== "permanent").map((w) => w.id);
  const stock = await q.query<{ item_id: string; qty: number }>("SELECT item_id, qty FROM inventory WHERE player_id=$1 AND qty > 0 AND item_id = ANY($2)", [pid, stockIds]);
  const lv = levelFromXp(p.xp, cfg.levels);
  const self = viewer === pid;
  const e = energyNow(p.energy, new Date(p.energy_at).getTime(), Date.now(), energyCfgOf(cfg, p));
  // «Личное дело №N»: the place in the authority top
  const [pl] = await q.query<{ place: number }>(
    "SELECT COUNT(*)::int + 1 AS place FROM players o WHERE o.banned_at IS NULL AND (o.xp > $2 OR (o.xp = $2 AND o.id < $1))",
    [p.id, p.xp],
  );
  return {
    id: p.id, self, name: p.display_name, username: p.username, photo: p.photo_url, place: Number(pl?.place ?? 0),
    achPoints: Number((p as PlayerRow & { ach_points?: number }).ach_points ?? 0),
    cases: await casesView(q, pid),
    arsenal: self ? await weaponDay(q, pid, stockIds.map((id) => ({ id, qty: Number(stock.find((r) => r.item_id === id)?.qty ?? 0) })).filter((w) => w.qty > 0), now) : [],
    // what he gained in the last 24 hours (the money and energy only for himself, as the balances)
    // other players do not see his money and weapons (only the most he ever had, in the achievements)
    day: await (async () => {
      const d = await gainsDay(q, pid, now);
      return self ? d : Object.fromEntries(Object.entries(d).filter(([k]) => !CURRENCIES.includes(k as Currency) && !itemById(k)?.weapon));
    })(),
    beardDays: await (async () => {
      const [sh] = await q.query<{ shaved_at: Date | null }>("SELECT shaved_at FROM players WHERE id=$1", [pid]);
      return sh?.shaved_at ? unshavenDays(new Date(sh.shaved_at).getTime(), now) : 0;
    })(),
    level: lv.level, xp: Number(p.xp), levelXp: lv.into, levelNeed: lv.need,
    firstSeen: new Date(p.created_at).getTime(), lastSeen: new Date(p.last_seen_at).getTime(), activeDays: p.active_days,
    wallet: self ? await balances(q, pid) : null,
    energy: self ? e.energy : null,
    energyMax: self ? energyCfgOf(cfg, p).max : null,
    stats: {
      totalDamage: Number(s?.total_damage ?? 0), weapons: s?.weapons ?? {}, taskSteps: s?.task_steps ?? 0, tasksDone: s?.tasks_done ?? 0,
      locationsDone: clears.n, locationsTotal: LOCATIONS.length, yardFound: s?.yard_found ?? 0, rewardsGot: s?.rewards_got ?? 0,
      fightsWon: fw.won, fightsLost: fw.lost,
    },
    bosses: OPEN_BOSSES(cfg.bossOpen).map((b) => {
      const r = perBoss.find((x) => x.boss_id === b.id);
      return { id: b.id, damage: Number(r?.damage ?? 0), hits: r?.hits ?? 0, wins: r?.wins ?? 0 };
    }),
    clan: clan ?? null,
    social: await socialView(q, viewer, pid, now),
    // the [+] in his room: none / sent / incoming / friends
    friend: await friendState(q, viewer, pid),
    // «Новости»: only in the own dossier
    news: self ? await newsView(q, pid, now) : null,
    // the damage of this week (the dossier: it starts again every Monday, the same week as the rating)
    weekDamage: await (async () => {
      const [w] = await q.query<{ damage: number }>("SELECT damage FROM weekly_stats WHERE week=$1 AND player_id=$2", [weekKey(now), pid]);
      return Number(w?.damage ?? 0);
    })(),
    // all the talents he got: put in on the path and the ones still lying unspent (the user 2026-11-25)
    talentsIn: talentsSpent(await weaponTalents(q, pid)) + Number((p as { talents?: number }).talents ?? 0),
    // нычки the player asks for; a visitor also sees how many of them he has himself and his gifts left today
    stashWish: await stashWish(q, pid),
    stashGive: self ? null : await (async () => {
      const wish = await stashWish(q, pid);
      const mine = wish.length ? await q.query<{ item_id: string; qty: number }>("SELECT item_id, qty FROM inventory WHERE player_id=$1 AND item_id = ANY($2)", [viewer, wish]) : [];
      return { left: await giftsLeft(q, viewer, now, pid), have: Object.fromEntries(mine.map((r) => [r.item_id, Number(r.qty)])) as Record<string, number> };
    })(),
    equipped: app?.equipped ?? {},
    // the beard grows on whoever does not come and shave: a visitor sees it too
    body: await (async () => {
      const [sh] = await q.query<{ shaved_at: Date | null }>("SELECT shaved_at FROM players WHERE id=$1", [pid]);
      return { ...normalizeLook(app?.body), beard: sh?.shaved_at ? beardLevel(new Date(sh.shaved_at).getTime(), now) : 0 };
    })(),
    frame: (await framesFor(q, [pid], now)).get(pid) ?? null,
    achievements: await achievementsView(q, pid, cfg),
    room: await (async () => {
      const h = await homeView(q, pid);
      return { id: h.room, levels: h.levels, pieces: h.pieces, decor: h.decor, trophies: h.trophies };
    })(),
  };
}
