import { newbieClaim } from "./systems/newbie.ts";
import { tosyaBuy } from "./systems/tosya.ts";
import { heistAuto, heistOpen, heistPick, heistRush } from "./systems/heist.ts";
import { raidAttack, raidBagOpen, raidFlee, raidStart, raidCamp, raidClaim, raidFort } from "./systems/raids.ts";
import * as zarub from "./systems/zarub.ts";
import * as baul from "./systems/baul.ts";
import * as masters from "./systems/masters.ts";
import * as bandit from "./systems/bandit.ts";
import * as obshak from "./systems/obshak.ts";
import { SUPPORT_KINDS, SUPPORT_MAX, supportSend } from "./systems/support.ts";
import { shodBoost, shodBoostOn, shodSlot, shodTake, shodTick } from "./systems/shodnyak.ts";
import { fightSlots } from "../content/fight-slots.ts";
import { vanExchange, vanPack } from "./systems/van.ts";
import { VAN_GIVES } from "../content/van.ts";
import { fortuneBagOpen, fortuneBuy, fortuneCupsPick, fortuneCupsStart, fortunePrizeTake, fortuneSpin } from "./systems/fortune.ts";
import { autoSet, runAutos } from "./systems/autos.ts";
import { randomInt } from "node:crypto";
import { GameError, type Db, type Queryable } from "./db.ts";
import { loadConfig } from "./config.ts";
import { lockPlayer, type Ctx } from "./core.ts";
import { num, oneOf, str } from "./http.ts";
import * as combat from "./systems/combat.ts";
import * as combo from "./systems/combo.ts";
import * as locations from "./systems/locations.ts";
import * as swap from "./systems/swap.ts";
import * as yard from "./systems/yard.ts";
import * as shop from "./systems/shop.ts";
import * as counters from "./systems/counters.ts";
import { openAchBox } from "./systems/achbox.ts";
import * as clans from "./systems/clans.ts";
import * as daily from "./systems/daily.ts";
import * as extras from "./systems/extras.ts";
import * as games from "./systems/games.ts";
import * as craft from "./systems/craft.ts";
import * as bj from "./systems/blackjack.ts";
import * as home from "./systems/home.ts";
import { craftById } from "../content/craft.ts";
import * as quests from "./systems/quests.ts";
import * as monthly from "./systems/monthly.ts";
import * as notify from "./systems/notify.ts";
import * as rating from "./systems/rating.ts";
import * as extras2 from "./systems/minigame-extras.ts";
import * as clanBoss from "./systems/clan-boss.ts";
import * as duels from "./systems/duels.ts";
import * as social from "./systems/social.ts";
import * as friends from "./systems/friends.ts";
import * as achievements from "./systems/achievements.ts";
import { taskById } from "../content/locations.ts";
import { weaponById } from "../content/items.ts";
import { gameState } from "./systems/state.ts";
import { actionText, refusedText } from "./action-text.ts";
import { EXCHANGE_FROM, EXCHANGE_TO } from "../content/currencies.ts";
import { WEARABLE_SLOTS } from "../content/items.ts";

/** Server-side randomness: crypto-grade, never from the client. */
export const secureRng = () => randomInt(0, 2 ** 31) / 2 ** 31;

export async function makeCtx(q: Queryable, pid: number, opts: { now?: number; rng?: () => number } = {}): Promise<Ctx> {
  const now = opts.now ?? Date.now();
  return { q, pid, now, cfg: await loadConfig(q, now), rng: opts.rng ?? secureRng };
}

/**
 * Runs fn in one transaction with the player row locked (regen applied), then returns its result plus fresh state.
 * `split`: the state is built in a second transaction after the first commits. An action may hold shared locks (a hit
 * holds the GLOBAL boss row) — building the whole state (~90 queries) inside that transaction made every player's
 * hit wait for everyone else's state: the game crawled when many fought at once.
 */
export async function inPlayerTx<T>(db: Db, pid: number, fn: (ctx: Ctx) => Promise<T>, opts: { now?: number; rng?: () => number; split?: boolean; noState?: boolean } = {}) {
  const begin = async (q: Queryable) => {
    const ctx = await makeCtx(q, pid, opts);
    const p = await lockPlayer(ctx);
    if (p.banned_at) throw new GameError("banned", `Аккаунт заблокирован${p.ban_reason ? `: ${p.ban_reason}` : ""}`, 403);
    return ctx;
  };
  if (!opts.split) {
    return db.tx(async (q) => {
      const ctx = await begin(q);
      const result = await fn(ctx);
      return { result, state: await gameState(ctx) };
    });
  }
  const result = await db.tx(async (q) => fn(await begin(q)));
  // the weapon hits: the boss screen takes only the hit's result (and asks for the state itself when the fight ends),
  // so the full state (≈100 queries) is not built for every tap
  if (opts.noState) return { result, state: null as unknown as Awaited<ReturnType<typeof gameState>> };
  const state = await db.tx(async (q) => gameState(await begin(q)));
  return { result, state };
}

/** the cron: the rewards of the won fights of the players who are away (settleMyWins — the others get theirs on any request) */
export async function settleAllWins(db: Db, now = Date.now()) {
  const ids = (await db.query<{ player_id: number }>("SELECT DISTINCT player_id FROM fights WHERE status='won' AND reward IS NULL LIMIT 200")).map((r) => Number(r.player_id));
  let n = 0;
  for (const pid of ids) {
    try {
      await db.tx(async (q) => {
        const ctx = await makeCtx(q, pid, { now });
        await lockPlayer(ctx);
        await combat.settleMyWins(ctx);
      });
      n++;
    } catch { /* one player's trouble must not stop the others */ }
  }
  return { players: n };
}

export const ACTIONS = [
  "fight_start", "attack", "fight_claim", "fight_flee", "combo_claim",
  "task", "location_claim", "business_up", "business_claim",
  "yard_pick",
  "buy", "exchange", "use", "energy_refill", "equip", "unequip",
  "clan_create", "clan_join", "clan_leave", "clan_kick", "clan_transfer",
  "daily_claim", "sell", "sell_many", "rename", "slots_spin",
  "equipment_upgrade", "talent_up", "talent_reset", "talent_auto", "room_buy", "room_set", "look_set", "decor_set", "decor_save", "piece_buy", "help_seen", "starter_gift", "guide_step",
  "quest_claim", "quest_chest", "notify_set", "achievement_claim", "achievement_claim_all", "ach_box_open", "prize_claim", "clan_edit",
  "game_start", "zonk_move", "zonk_give_up", "zonk_hints", "zonk_choice", "zonk_bag", "roach_squash", "pigeon_scare", "poker_play", "poker_swap", "poker_stand", "bj_open", "bj_invite", "bj_join", "bj_decline", "bj_leave", "bj_bet", "bj_unbet", "bj_insure", "bj_move", "upgrade", "up_sell", "up_take", "craft_put", "craft_take", "craft_make", "craft_box_buy", "dealer_buy", "toolbox_spin", "craft_split", "dealer_talk", "part_buy", "shave", "tosya_buy", "newbie_claim", "heist_pick", "heist_rush", "heist_open", "heist_auto", "auto_set", "craft_preset_save", "craft_preset_apply", "craft_preset_delete", "van_exchange", "van_pack", "fortune_buy", "fortune_spin", "fortune_cups", "fortune_prize_take", "fortune_cup_pick", "fortune_bag", "raid_start", "raid_attack", "raid_flee", "raid_bag", "raid_camp", "raid_claim", "raid_fort", "shod_take", "shod_slot", "shod_boost", "poker_reset", "poker_case", "fight_slots", "shod_boost_on", "stash_boost_on", "acid_on",
  "clan_cancel", "clan_accept", "clan_reject", "clan_boss_hit", "duel_create", "duel_answer", "duel_play", "stash_collect", "stash_wish", "stash_gift", "stash_accept", "social_pump", "social_fight", "social_spit", "notes_read", "month_buy", "month_claim",
  "bandit_spin", "bandit_chest", "bandit_pull", "zarub_start", "zarub_skip", "zarub_close", "zarub_melt", "zarub_bag", "master_buy", "master_step", "obshak_buy", "obshak_claim", "baul_open", "friend_add", "friend_answer", "friend_remove", "support_send",
] as const;
export type ActionType = (typeof ACTIONS)[number];

/** Runs the action, then feeds daily quests and reminders from what it did. */
export async function dispatch(ctx: Ctx, type: ActionType, body: Record<string, unknown>): Promise<unknown> {
  const result = await perform(ctx, type, body);
  await afterAction(ctx, type, result);
  return result;
}

async function afterAction(ctx: Ctx, type: ActionType, result: unknown) {
  const r = (result ?? {}) as Record<string, unknown>;
  switch (type) {
    case "attack": {
      // «Урон от Иглы» is the fund's damage (content/obshak.ts): no tasks, no rating, no «Сходняк»
      if (r.weapon === "needle") return;
      await quests.questTick(ctx, "damage", Number(r.damage) || 0);
      await rating.addWeeklyDamage(ctx, Number(r.damage) || 0);
      await shodTick(ctx, "damage", Number(r.damage) || 0);
      await quests.questTick(ctx, "hits", Number(r.count) || 1);
      // «Задания дня»: the weapons used (spent ones — a knife, a gun, a cannon; not the free fist, poke, kick)
      if (weaponById(String(r.weapon))?.weapon.kind !== "permanent") await quests.questOnly(ctx, "weapon", Number(r.count) || 1);
      // a free weapon (fist, mouse, candle) rests 5 hours: remind when it is ready again
      if (typeof r.readyAt === "number" && weaponById(String(r.weapon))?.weapon.kind === "permanent") {
        await notify.schedule(ctx.q, ctx.pid, "fist_ready", r.readyAt, { fightId: r.fightId, weapon: r.weapon });
      }
      return;
    }
    case "task": {
      await quests.questTick(ctx, "steps", 1);
      if (r.stash) await monthly.monthTick(ctx, "stash", 1);
      await quests.questTick(ctx, "energy", taskById(String(r.taskId))?.task.energy ?? 0);
      return;
    }
    case "yard_pick": return quests.questTick(ctx, "yard", 1);
    case "buy": {
      // the achievements «Шопоголик»: money spent in the shop
      const paid = r.paid as { currency?: string; amount?: number } | undefined;
      if (paid && (paid.currency === "RUB")) await counters.bump(ctx.q, ctx.pid, `spent${paid.currency}`, Number(paid.amount) || 0);
      return quests.questTick(ctx, "buy", 1);
    }
    case "exchange": {
      await counters.bump(ctx.q, ctx.pid, "exchanges", 1);
      return quests.questTick(ctx, "exchange", 1);
    }
    case "upgrade": {
      // «Апгрейдер», «Рисковый» (15% and less), «Везунчик» (wins in a row)
      if (r.won) {
        await counters.bump(ctx.q, ctx.pid, "upgWins", 1);
        if (Number(r.chance) <= 0.1501) await counters.bump(ctx.q, ctx.pid, "upgLowWins", 1);
        await counters.bump(ctx.q, ctx.pid, "upgRun", 1);
        const run = (await counters.countersOf(ctx.q, ctx.pid)).upgRun ?? 0;
        await counters.setMax(ctx.q, ctx.pid, "upgStreak", run);
      } else await counters.setTo(ctx.q, ctx.pid, "upgRun", 0);
      return quests.questTick(ctx, "upgrader", 1);
    }
    case "social_pump":
    case "social_fight":
    case "social_spit": {
      await monthly.monthTick(ctx, type === "social_pump" ? "pump" : type === "social_fight" ? "fight" : "spit", 1);
      return quests.questTick(ctx, "social", 1);
    }
    case "craft_make": {
      await monthly.monthTick(ctx, "craft", 1);
      // «Задания дня»: a tool of level 1 made in the garage
      return craftById(String(r.itemId))?.level === 1 ? quests.questOnly(ctx, "craft", 1) : undefined;
    }
    case "bandit_spin": return quests.questOnly(ctx, "bandit", 1);
    case "fortune_spin": return quests.questOnly(ctx, "fortune", Number(r.spins) || 1);
    case "clan_create": return counters.setMax(ctx.q, ctx.pid, "clanCreated", 1);
    case "clan_leave": return counters.setMax(ctx.q, ctx.pid, "clanLeft", 1);
    case "slots_spin": return quests.questTick(ctx, "slots", 1);
    case "daily_claim": return notify.scheduleStreak(ctx, Number(r.streak) || 1);
    // the mini-game quests: a counted poker hand, a finished zonk game, a squashed roach (blackjack rounds: blackjack.ts)
    case "poker_play":
    case "poker_swap":
    case "poker_stand": return r.phase === "done" ? quests.questTick(ctx, "poker", 1) : undefined;
    case "game_start":
    case "zonk_move":
    case "zonk_choice":
    case "zonk_give_up": return r.status === "done" ? quests.questTick(ctx, "zonk", 1) : undefined;
    case "roach_squash": return r.reward ? quests.questTick(ctx, "roach", 1) : undefined;
    case "clan_boss_hit": {
      await quests.questTick(ctx, "damage", Number(r.damage) || 0);
      await quests.questTick(ctx, "hits", Number(r.count) || 1);
      return;
    }
    default: return;
  }
}

function perform(ctx: Ctx, type: ActionType, body: Record<string, unknown>): Promise<unknown> {
  const idem = typeof body.idem === "string" ? body.idem.slice(0, 80) : undefined;
  switch (type) {
    case "fight_start": return combat.startFight(ctx, str(body.boss, "boss", 40), body.solo === true, body.mode === undefined ? "pacan" : oneOf(body.mode, ["pacan", "blat", "avtor"] as const, "mode"), body.combo == null ? null : oneOf(body.combo, ["pacan", "blat", "avtor"] as const, "combo"));
    case "combo_claim": return combo.comboClaim(ctx, str(body.boss, "boss", 40), str(body.mode, "mode", 10));
    case "attack": return combat.attack(ctx, str(body.weapon, "weapon", 40), idem, body.count === undefined ? 1 : num(body.count, "count"), body.rush === true);
    case "fight_claim": return combat.claimFight(ctx, num(body.fightId, "fightId"));
    case "fight_flee": return combat.fleeFight(ctx);
    case "task": return locations.doTask(ctx, str(body.taskId, "taskId", 40));
    case "location_claim": return locations.claimLocation(ctx, str(body.locationId, "locationId", 40), body.mode === "night" ? "night" : "day");
    case "business_up": return locations.businessUp(ctx, str(body.bizId, "bizId", 40));
    case "business_claim": return locations.businessClaim(ctx);
    case "yard_pick": return yard.yardPick(ctx, num(body.itemId, "itemId"));
    case "buy": return shop.buy(ctx, str(body.offerId, "offerId", 40), idem, body.qty === undefined ? 1 : num(body.qty, "qty"));
    case "exchange": return shop.exchange(ctx, oneOf(body.from, EXCHANGE_FROM, "from"), oneOf(body.to, EXCHANGE_TO, "to"), num(body.amount, "amount"), idem);
    case "use": return shop.useItem(ctx, str(body.itemId, "itemId", 40));
    case "energy_refill": return shop.energyRefill(ctx);
    case "equip": return shop.equip(ctx, str(body.itemId, "itemId", 40));
    case "unequip": return shop.unequip(ctx, oneOf(body.slot, WEARABLE_SLOTS, "slot"));
    case "ach_box_open": return openAchBox(ctx, body.all === true);
    case "clan_create": return clans.createClan(ctx, str(body.name, "name", 40), str(body.tag, "tag", 8), str(body.emblem, "emblem", 20), str(body.color, "color", 10));
    case "clan_join": return clans.joinClan(ctx, num(body.clanId, "clanId"));
    case "clan_leave": return clans.leaveClan(ctx);
    case "daily_claim": return daily.claimDaily(ctx);
    case "sell": return extras.sellItem(ctx, str(body.itemId, "itemId", 40), body.qty === undefined ? 1 : num(body.qty, "qty"));
    case "sell_many": return sellMany(ctx, body);
    case "rename": return extras.rename(ctx, str(body.name, "name", 60));
    case "slots_spin": return extras.spinSlots(ctx);
    case "bandit_spin": return bandit.banditSpinAction(ctx, body);
    case "bandit_chest": return bandit.banditChest(ctx);
    case "bandit_pull": return bandit.banditPull(ctx, body);
    case "equipment_upgrade": return home.upgradeEquipment(ctx, str(body.id, "id", 40));
    case "talent_up": return home.upgradeTalent(ctx, str(body.weapon, "weapon", 40), str(body.branch, "branch", 10));
    case "talent_reset": return home.resetTalents(ctx);
    case "talent_auto": return home.setTalentAuto(ctx, body.on === true);
    case "room_buy": return home.buyRoom(ctx, str(body.id, "id", 40));
    case "room_set": return home.setRoom(ctx, str(body.id, "id", 40));
    case "look_set": return home.setLook(ctx, body);
    case "decor_set": return home.setDecor(ctx, str(body.id, "id", 40), num(body.stage, "stage"));
    case "decor_save": return home.saveDecor(ctx, (body.decor && typeof body.decor === "object" ? body.decor : {}) as Record<string, unknown>);
    case "piece_buy": return home.buyPiece(ctx, str(body.id, "id", 40), num(body.piece, "piece"));
    case "starter_gift": return home.starterGift(ctx);
    case "guide_step": return home.guideStep(ctx, str(body.step, "step", 20));
    case "help_seen": return home.helpSeen(ctx, str(body.topic, "topic", 40));
    case "clan_kick": return clans.kickMember(ctx, num(body.playerId, "playerId"));
    case "clan_transfer": return clans.transferLeader(ctx, num(body.playerId, "playerId"));
    case "quest_claim": return quests.claimQuest(ctx, str(body.id, "id", 40));
    case "quest_chest": return quests.openQuestChest(ctx);
    case "month_buy": return monthly.buyMonthDay(ctx, num(body.day, "day"));
    case "month_claim": return monthly.claimMonthTier(ctx, str(body.id, "id", 10));
    case "notify_set": return notify.setNotify(ctx, body.on === true, body.granted === true);
    case "achievement_claim": return achievements.claimAchievement(ctx, str(body.id, "id", 40));
    case "achievement_claim_all": return achievements.claimAllAchievements(ctx);
    case "prize_claim": return rating.claimPrize(ctx, num(body.id, "id"));
    case "clan_edit": return clans.editClan(ctx, str(body.name, "name", 40), str(body.emblem, "emblem", 20), str(body.color, "color", 10), typeof body.description === "string" ? body.description.slice(0, 400) : "");
    case "game_start": return games.startGame(ctx, oneOf(body.game, ["zonk"] as const, "game"), body.level === undefined ? 1 : num(body.level, "level"));
    case "zonk_give_up": return games.zonkGiveUp(ctx);
    case "zonk_bag": return games.zonkBagOpen(ctx, str(body.bag, "bag"));
    case "zonk_hints": return games.zonkHints(ctx, body.on === true);
    case "zonk_choice": return games.zonkChoice(ctx, oneOf(body.go, ["end", "continue"] as const, "go"));
    case "bj_open": return bj.bjOpen(ctx);
    case "bj_invite": return bj.bjInvite(ctx, num(body.playerId, "playerId"));
    case "bj_join": return bj.bjJoin(ctx, num(body.inviteId, "inviteId"));
    case "bj_decline": return bj.bjDecline(ctx, num(body.inviteId, "inviteId"));
    case "bj_leave": return bj.bjLeave(ctx);
    case "bj_bet": return bj.bjBet(ctx, body.free === true ? 0 : num(body.bet, "bet"), body.pp === undefined ? 0 : num(body.pp, "pp"), body.t3 === undefined ? 0 : num(body.t3, "t3"), body.free === true);
    case "bj_unbet": return bj.bjUnbet(ctx);
    case "bj_insure": return bj.bjInsure(ctx, body.take === true);
    case "bj_move": return bj.bjMove(ctx, oneOf(body.move, ["hit", "stand", "double", "split"] as const, "move"));
    case "zonk_move": return games.zonkMove(ctx, Array.isArray(body.pick) ? body.pick.slice(0, 6).map((x) => Number(x)) : [], oneOf(body.then, ["roll", "bank"] as const, "then"));
    case "poker_play": return games.playPoker(ctx, body.chip === true);
    case "poker_reset": return games.resetPokerLimit(ctx);
    case "poker_case": return games.openPokerCase(ctx, Number(body.n));
    case "fight_slots": return saveFightSlots(ctx, body.slots);
    case "shod_boost_on": return shodBoostOn(ctx, !!body.on);
    case "stash_boost_on": return craft.stashBoostOn(ctx);
    case "acid_on": return craft.acidOn(ctx);
    case "roach_squash": return extras2.squashRoach(ctx);
    case "pigeon_scare": return extras2.scarePigeon(ctx, Number(body.slot));
    case "duel_create": return duels.createDuel(ctx, num(body.to, "to"), num(body.stake, "stake"));
    case "duel_answer": return duels.answerDuel(ctx, num(body.id, "id"), oneOf(body.answer, ["accept", "decline", "cancel"] as const, "answer"));
    case "duel_play": return duels.playDuel(ctx, num(body.id, "id"));
    case "clan_boss_hit": return clanBoss.hitClanBoss(ctx, str(body.weapon, "weapon", 40), body.count === undefined ? 1 : num(body.count, "count"));
    case "poker_swap": return games.pokerSwap(ctx, num(body.index, "index"));
    case "poker_stand": return games.pokerStand(ctx);
    case "upgrade": return games.upgrade(
      ctx,
      body.uid !== undefined ? { uid: num(body.uid, "uid") } : { item: str(body.stake, "stake", 40), qty: body.qty === undefined ? 1 : num(body.qty, "qty") },
      str(body.mode, "mode", 8),
    );
    case "up_sell": return games.sellUpgraded(ctx, num(body.uid, "uid"));
    case "craft_put": return craft.craftPut(ctx, str(body.itemId, "itemId", 40), body.slot === undefined ? undefined : num(body.slot, "slot"));
    case "craft_take": return craft.craftTake(ctx, num(body.slot, "slot"));
    case "craft_make": return craft.craftMake(ctx, str(body.itemId, "itemId", 40));
    case "craft_box_buy": return craft.craftBoxBuy(ctx);
    case "craft_preset_save": return craft.craftPresetSave(ctx, str(body.name, "name", 60), body.id === undefined ? undefined : num(body.id, "id"));
    case "craft_preset_apply": return craft.craftPresetApply(ctx, num(body.id, "id"));
    case "craft_preset_delete": return craft.craftPresetDelete(ctx, num(body.id, "id"));
    case "dealer_talk": return shop.dealerTalk(ctx, (Array.isArray(body.answers) ? body.answers : []).slice(0, 12).map((x) => Number(x)));
    case "shave": return home.shave(ctx);
    case "newbie_claim": return newbieClaim(ctx, String(body.id ?? ""));
    case "tosya_buy": return tosyaBuy(ctx, Number(body.slot));
    case "heist_pick": return heistPick(ctx, Number(body.slot));
    case "heist_rush": return heistRush(ctx, Number(body.slot));
    case "heist_open": return heistOpen(ctx, Number(body.slot));
    case "heist_auto": return heistAuto(ctx, Number(body.slot));
    case "van_exchange": return vanExchange(ctx, oneOf(body.give, VAN_GIVES, "give"), num(body.qty, "qty"));
    case "van_pack": return vanPack(ctx, str(body.id, "id", 20));
    case "fortune_buy": return fortuneBuy(ctx, num(body.qty, "qty"));
    case "fortune_spin": return fortuneSpin(ctx, body.all === true);
    case "fortune_cups": return fortuneCupsStart(ctx);
    case "fortune_prize_take": return fortunePrizeTake(ctx);
    case "raid_start": return raidStart(ctx, str(body.building, "building"), body.mode === "cut" ? "cut" : "active");
    case "raid_camp": return raidCamp(ctx, str(body.yard, "yard", 20));
    case "raid_claim": return raidClaim(ctx, num(body.claim, "claim"));
    case "raid_fort": return raidFort(ctx, str(body.building, "building", 40), str(body.kind, "kind", 12));
    case "raid_attack": return raidAttack(ctx, str(body.weapon, "weapon"), body.count === undefined ? 1 : num(body.count, "count"), body.rush === true);
    case "raid_flee": return raidFlee(ctx);
    case "raid_bag": return raidBagOpen(ctx, Number(body.n));
    case "master_buy": return masters.masterBuy(ctx, str(body.master, "master", 10), num(body.slot, "slot"));
    case "master_step": return masters.masterStep(ctx, str(body.master, "master", 10));
    case "obshak_buy": return obshak.obshakBuy(ctx, str(body.level, "level", 10));
    case "obshak_claim": return obshak.obshakClaim(ctx);
    case "support_send": return supportSend(ctx, oneOf(body.kind, SUPPORT_KINDS, "kind"), str(body.text, "text", SUPPORT_MAX));
    case "baul_open": return baul.baulOpen(ctx);
    case "zarub_start": return zarub.zarubStart(ctx, str(body.mode, "mode", 10));
    case "zarub_skip": return zarub.zarubSkip(ctx, num(body.index, "index"));
    case "zarub_close": return zarub.zarubClose(ctx);
    case "zarub_melt": return zarub.zarubMelt(ctx);
    case "zarub_bag": return zarub.zarubBag(ctx, str(body.mode, "mode", 10), num(body.bag, "bag"));
    case "shod_take": return shodTake(ctx, str(body.id, "id", 40));
    case "shod_slot": return shodSlot(ctx);
    case "shod_boost": return shodBoost(ctx, str(body.weapon, "weapon", 40));
    case "fortune_bag": return fortuneBagOpen(ctx, str(body.bag, "bag"));
    case "fortune_cup_pick": return fortuneCupsPick(ctx, num(body.index, "index"));
    case "auto_set": return autoSet(ctx, str(body.kind, "kind", 10), str(body.target, "target", 40), body.on === true, body.mode === undefined ? "" : str(body.mode, "mode", 10));
    case "part_buy": return craft.partBuy(ctx, str(body.itemId, "itemId", 40), num(body.qty, "qty"));
    case "toolbox_spin": return craft.toolboxSpin(ctx);
    case "dealer_buy": return craft.dealerBuy(ctx, str(body.itemId, "itemId", 40), body.qty === undefined ? 1 : num(body.qty, "qty"));
    case "craft_split": return craft.craftSplit(ctx, str(body.itemId, "itemId", 40));
    case "up_take": return games.takeUpgradedOut(ctx, num(body.uid, "uid"), body.use === true);
    case "stash_collect": return locations.collectStashSet(ctx, str(body.set, "set", 30));
    case "stash_wish": return swap.setStashWish(ctx, body.items);
    case "stash_gift": return swap.giftStash(ctx, num(body.to, "to"), str(body.itemId, "itemId", 40), body.qty === undefined ? 1 : num(body.qty, "qty"));
    case "social_pump": return social.pump(ctx, num(body.to, "to"));
    case "social_fight": return social.fight(ctx, num(body.to, "to"));
    case "social_spit": return social.spit(ctx, num(body.to, "to"));
    case "notes_read": return social.readNotes(ctx);
    case "friend_add": return friends.friendAdd(ctx, num(body.to, "to"));
    case "friend_answer": return friends.friendAnswer(ctx, num(body.from, "from"), body.yes === true);
    case "friend_remove": return friends.friendRemove(ctx, num(body.id, "id"));
    case "stash_accept": return swap.acceptGifts(ctx, body.id === undefined || body.id === null ? null : num(body.id, "id"));
    case "clan_cancel": return clans.cancelRequest(ctx);
    case "clan_accept": return clans.answerRequest(ctx, num(body.playerId, "playerId"), true);
    case "clan_reject": return clans.answerRequest(ctx, num(body.playerId, "playerId"), false);
    default: throw new GameError("bad_action", "Неизвестное действие");
  }
}

/** Actions not written to the action log: hits are already in boss_hits, help_seen is noise. */
const NOT_LOGGED = new Set<ActionType>(["attack", "help_seen"]);

export async function logAction(q: Queryable, pid: number, type: string, ok: boolean, info: string | null, now: number) {
  await q.query("INSERT INTO action_log (player_id, type, ok, info, at) VALUES ($1,$2,$3,$4,$5)", [pid, type, ok, info, new Date(now)]);
}

/** the hits whose screens read only the result (boss.tsx, raids.tsx): no full state after them */
const NO_STATE = new Set<string>(["attack", "raid_attack"]);

export async function runAction(db: Db, pid: number, type: ActionType, body: Record<string, unknown>, opts: { now?: number; rng?: () => number; withState?: boolean } = {}) {
  try {
    const out = await inPlayerTx(db, pid, async (ctx) => {
      const r = await dispatch(ctx, type, body);
      if (!NOT_LOGGED.has(type)) await logAction(ctx.q, pid, type, true, actionText(type, body, r)?.slice(0, 500) ?? null, ctx.now);
      return r;
    }, { ...opts, split: true, noState: NO_STATE.has(type) && !opts.withState });
    // a toggle switched on: the automation does its part at once (then every 15 min by the cron), the state shows it
    if (type === "auto_set" && body.on === true) {
      await runAutos(db, pid, opts.now ?? Date.now());
      return { result: out.result, state: (await inPlayerTx(db, pid, async () => null, opts)).state };
    }
    return out;
  } catch (e) {
    // refused actions are logged too (outside the rolled-back transaction): spam and cheating attempts show up here
    if (e instanceof GameError && e.status < 500 && e.code !== "banned" && !NOT_LOGGED.has(type)) {
      await logAction(db, pid, type, false, refusedText(type, body, e.message).slice(0, 500), opts.now ?? Date.now()).catch(() => {});
    }
    throw e;
  }
}

/** «Скупка»: everything the player picked (finds and parts by count, upgraded ★ things by uid) in one go. */
async function sellMany(ctx: Ctx, body: Record<string, unknown>) {
  const want = new Map<string, number>();
  for (const x of (Array.isArray(body.items) ? body.items : []).slice(0, 200)) {
    const o = (x ?? {}) as Record<string, unknown>;
    const id = str(o.itemId, "itemId", 40);
    const qty = num(o.qty, "qty");
    if (!Number.isInteger(qty) || qty < 1) throw new GameError("bad_qty", "Некорректное количество");
    want.set(id, (want.get(id) ?? 0) + qty);
  }
  const uids = [...new Set((Array.isArray(body.uids) ? body.uids : []).slice(0, 50).map((u) => num(u, "uid")))];
  if (!want.size && !uids.length) throw new GameError("nothing", "Ничего не выбрано");
  let got = 0, gotPap = 0;
  let count = 0;
  // the parts go for папиросы, the rest for roubles
  for (const [id, qty] of want) { const r = await extras.sellItem(ctx, id, qty); if (r.currency === "PAP") gotPap += Number(r.got) || 0; else got += Number(r.got) || 0; count += qty; }
  for (const uid of uids) { const r = await games.sellUpgraded(ctx, uid); got += Number(r.got) || 0; count += 1; }
  return { got, gotPap, count };
}

/** the fight panel's six weapon cells, cleaned up and kept */
async function saveFightSlots(ctx: Ctx, raw: unknown) {
  const slots = fightSlots(raw);
  await ctx.q.query("UPDATE players SET fight_slots=$2 WHERE id=$1", [ctx.pid, JSON.stringify(slots)]);
  return { slots };
}
