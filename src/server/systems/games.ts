/*
 * Мини-игры во дворе (правила — content/games.ts): зонк идёт партиями, состояние партии лежит в таблице games;
 * покер и апгрейдер — одно действие. Блэкджек — общий стол, он в systems/blackjack.ts. Колоду тасует и кости кидает
 * только сервер.
 */
import { cached, MEMO_OFF } from "../memo.ts";
import { bump } from "./counters.ts";
import { GameError, type Queryable } from "../db.ts";
import { addGameWeekly, setGameBest } from "./minigame-extras.ts";
import { duelScore } from "./duels.ts";
import { addItem, addMoney, grantReward, itemQty, ledger, moscowDay, takeItem, takeMoney, type Ctx, type Granted } from "../core.ts";
import { useItem } from "./shop.ts";
import { ZONK_BAGS, ZONK_BAG_DONE, ZONK_BAG_TATTOO_CHANCE, ZONK_BAG_LOOT, ZONK_MATCHES, ZONK_CONT_PENALTY, UPGRADE_RULES, POKER_RULES, POKER_FREE, POKER_RESET, POKER_CHIP, POKER_CASES, POKER_CASE_RUB, POKER_CASE_STASH, POKER_CASE_TATTOO, POKER_CASE_GOLD, POKER_CASE_XP, POKER_STICKER, pokerCheats, pokerHand, pokerHandDef, pokerLevel, pokerPay,
  GAME_RULES, ITEM_VALUES, ZONK_BANK_MIN, ZONK_DICE, ZONK_FAIL_XP, ZONK_LEVELS, ZONK_ROUNDS, upgradeChanceOf, upgradeMode, upgradeTarget, upgradeValue,
  zonkCombos, zonkHasScore, zonkLevelDef, zonkScore, zonkXpLevel,
  type Card, type GameKind,
  pokerRank,
} from "../../content/games.ts";
import { itemById } from "../../content/items.ts";
import { mergeRewards, type Reward } from "../../content/rewards.ts";
import { TATTOO_SETS } from "../../content/tattoos.ts";
import { STASH_IDS } from "../../content/stashes.ts";

/** round: the attempt now (1…ZONK_ROUNDS); total: points written down; last: how the previous attempt ended */
/** level: the difficulty (ZONK_LEVELS), target: the points to reach; old games (before the levels) have neither */
interface ZonkState { roll: number[]; turn: number; left: number; history: { kept: number[]; points: number }[]; round?: number; total?: number; last?: { points: number; zonk: boolean; roll?: number[] } | null; scores?: { points: number; zonk: boolean }[]; level?: number; target?: number;
  /** a zonk duel's game (systems/duels.ts): DUEL_ROUNDS attempts, no target, the points go to the duel */
  duel?: number; rounds?: number;
  /** the target reached: its prize is paid (prize), the choice is asked (ask) — «Закончить» or «Продолжить» (cont) */
  reached?: boolean; ask?: boolean; cont?: boolean; prize?: { reward: Granted | null; xp: number };
  /** zonks in a row after «Продолжить» (two in a row cost ZONK_CONT_PENALTY, then the count starts again) */
  zRow?: number;
  /** hints (the scoring dice and combinations light up): bought for this game (hintsPaid), switched on or off (hints) */
  hints?: boolean; hintsPaid?: boolean }
interface GameRow { id: number; kind: GameKind; paid: boolean; status: "active" | "done"; state: ZonkState; result: GameResult | null }
interface GameResult { outcome: string; title: string; reward: Granted | null; points?: number; won?: boolean; xp?: number; duel?: number }

const isEmpty = (r: Reward) => !r.currencies && !r.items && !r.xp && !r.energy;

async function activeGame(q: Queryable, pid: number, kind: GameKind): Promise<GameRow | null> {
  const [g] = await q.query<GameRow>("SELECT id, kind, paid, status, state, result FROM games WHERE player_id=$1 AND kind=$2 AND status='active' ORDER BY id DESC LIMIT 1", [pid, kind]);
  return g ?? null;
}
async function freeLeft(q: Queryable, pid: number, kind: GameKind, now: number) {
  const [r] = await q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM games WHERE player_id=$1 AND kind=$2 AND day=$3 AND NOT paid", [pid, kind, moscowDay(now)]);
  return Math.max(0, GAME_RULES[kind].freePerDay - r.n);
}

/** What the client sees of a zonk game. */
function viewOf(g: GameRow) {
  const s = g.state as ZonkState;
  return { id: g.id, kind: g.kind, paid: g.paid, status: g.status, result: g.result, roll: s.roll, turn: s.turn, left: s.left, history: s.history, round: s.round ?? 1, rounds: s.rounds ?? ZONK_ROUNDS, total: s.total ?? 0, last: s.last ?? null, scores: s.scores ?? [], level: s.level ?? 1, target: s.target ?? zonkLevelDef(1)!.target, duel: s.duel ?? null,
    reached: !!s.reached, ask: !!s.ask, cont: !!s.cont, prize: s.prize ?? null, hints: !!s.hints, hintsPaid: !!s.hintsPaid };
}

/** after «Продолжить» every second zonk in a row costs ZONK_CONT_PENALTY points (not below zero) */
function contPenalty(s: ZonkState) {
  if (!s.cont) return 0;
  s.zRow = (s.zRow ?? 0) + 1;
  if (s.zRow < 2) return 0;
  s.zRow = 0;
  const before = s.total ?? 0;
  s.total = Math.max(0, before - ZONK_CONT_PENALTY);
  return before - s.total;
}

/** the best zonk game of a Moscow day (all levels): who and how many points */
async function zonkRecord(q: Queryable, day: string) {
  // the same for everybody: computed at most every 30 s per server instance
  return MEMO_OFF ? zonkRecordNow(q, day) : cached(`zonk:${day}`, 30_000, () => zonkRecordNow(q, day));
}
async function zonkRecordNow(q: Queryable, day: string) {
  const [r] = await q.query<{ points: number; id: number; display_name: string; photo_url: string | null }>(
    `SELECT (g.result->>'points')::int AS points, p.id, p.display_name, p.photo_url FROM games g JOIN players p ON p.id = g.player_id
     WHERE g.kind='zonk' AND g.day=$1 AND g.status='done' AND g.result->>'points' IS NOT NULL AND (g.result->>'points')::int > 0 AND g.result->>'duel' IS NULL
     ORDER BY (g.result->>'points')::int DESC, g.updated_at ASC LIMIT 1`, [day]);
  return r ? { points: Number(r.points), playerId: r.id, name: r.display_name, photo: r.photo_url } : null;
}

export async function gamesView(q: Queryable, pid: number, now: number) {
  const g = await activeGame(q, pid, "zonk");
  const [p] = await q.query<{ zonk_xp: number }>("SELECT zonk_xp FROM players WHERE id=$1", [pid]);
  const xp = Number(p?.zonk_xp ?? 0);
  // the record of today; early in the day, before anyone has played — yesterday's
  const today = moscowDay(now);
  let record = await zonkRecord(q, today);
  let recordDay: "today" | "yesterday" = "today";
  if (!record) { record = await zonkRecord(q, moscowDay(now - 24 * 3600 * 1000)); recordDay = "yesterday"; }
  return {
    zonk: {
      freeLeft: await freeLeft(q, pid, "zonk", now), freePerDay: GAME_RULES.zonk.freePerDay, price: GAME_RULES.zonk.price,
      levels: ZONK_LEVELS, bankMin: ZONK_BANK_MIN, xp, ...zonkXpLevel(xp), record: record ? { ...record, day: recordDay } : null,
      active: g ? viewOf(g) : null,
    },
  };
}

export function shuffled(rng: () => number, decks = 1): Card[] {
  const deck: Card[] = [];
  for (let d = 0; d < decks; d++) for (let s = 0; s < 4; s++) for (let r = 1; r <= 13; r++) deck.push({ r, s });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1)) % (i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
const die = (rng: () => number) => 1 + (Math.floor(rng() * 6) % 6);

async function save(ctx: Ctx, g: GameRow) {
  await ctx.q.query("UPDATE games SET state=$2, status=$3, result=$4, updated_at=$5 WHERE id=$1", [g.id, JSON.stringify(g.state), g.status, g.result ? JSON.stringify(g.result) : null, new Date(ctx.now)]);
}

/** A new game at a difficulty level: its entry price (the first level-1 game of the day is free). */
export async function startGame(ctx: Ctx, kind: GameKind, level = 1) {
  if (!GAME_RULES[kind]) throw new GameError("bad_game", "Такой игры нет");
  const def = zonkLevelDef(level);
  if (!def) throw new GameError("bad_level", "Такого уровня нет");
  if (await activeGame(ctx.q, ctx.pid, kind)) throw new GameError("game_running", "Сначала доиграй начатую партию");
  const free = def.level === 1 && (await freeLeft(ctx.q, ctx.pid, kind, ctx.now)) > 0;
  if (!free) await takeMoney(ctx, def.entry.currency, def.entry.amount, `game:${kind}:${def.level}`);
  const state: ZonkState = { roll: Array.from({ length: ZONK_DICE }, () => die(ctx.rng)), turn: 0, left: ZONK_DICE, history: [], round: 1, total: 0, last: null, level: def.level, target: def.target };
  const [row] = await ctx.q.query<{ id: number }>(
    "INSERT INTO games (player_id, kind, day, paid, status, state, created_at, updated_at) VALUES ($1,$2,$3,$4,'active',$5,$6,$6) RETURNING id",
    [ctx.pid, kind, moscowDay(ctx.now), !free, JSON.stringify(state), new Date(ctx.now)],
  );
  const g: GameRow = { id: row.id, kind, paid: !free, status: "active", state, result: null };
  if (!zonkHasScore(state.roll)) {
    state.last = { points: 0, zonk: true, roll: state.roll };
    state.scores = [{ points: 0, zonk: true }];
    await nextZonkRound(ctx, g);
  }
  return viewOf(g);
}

/** A duel's zonk game for this player (systems/duels.ts checks the duel): DUEL_ROUNDS attempts, no target. */
export async function startDuelGame(ctx: Ctx, duelId: number, rounds: number) {
  if (await activeGame(ctx.q, ctx.pid, "zonk")) throw new GameError("game_running", "Сначала доиграй начатую партию");
  const state: ZonkState = { roll: Array.from({ length: ZONK_DICE }, () => die(ctx.rng)), turn: 0, left: ZONK_DICE, history: [], round: 1, total: 0, last: null, level: 1, target: 1e9, duel: duelId, rounds };
  const [row] = await ctx.q.query<{ id: number }>(
    "INSERT INTO games (player_id, kind, day, paid, status, state, created_at, updated_at) VALUES ($1,'zonk',$2,true,'active',$3,$4,$4) RETURNING id",
    [ctx.pid, moscowDay(ctx.now), JSON.stringify(state), new Date(ctx.now)],
  );
  const g: GameRow = { id: row.id, kind: "zonk", paid: true, status: "active", state, result: null };
  if (!zonkHasScore(state.roll)) {
    state.last = { points: 0, zonk: true, roll: state.roll };
    state.scores = [{ points: 0, zonk: true }];
    await nextZonkRound(ctx, g);
  }
  return { game: viewOf(g), gameId: row.id };
}

/** The game is over: the target reached (a win), or all attempts spent / given up (the small consolation). */
async function finishZonk(ctx: Ctx, g: GameRow, gaveUp = false) {
  const s = g.state as ZonkState;
  if (s.duel) {
    // a duel game: no level prize — the points go to the duel (the pot is paid when both have played)
    const points = gaveUp ? 0 : s.total ?? 0;
    await ctx.q.query("UPDATE players SET zonk_xp = zonk_xp + $2 WHERE id=$1", [ctx.pid, ZONK_FAIL_XP]);
    await addGameWeekly(ctx, "zonk", ZONK_FAIL_XP);
    s.roll = [];
    g.status = "done";
    g.result = { outcome: "duel", title: gaveUp ? "Дуэль: сдался" : `Дуэль: ${points} очков`, reward: null, points, xp: ZONK_FAIL_XP, duel: s.duel };
    await save(ctx, g);
    await duelScore(ctx, s.duel, points);
    await setGameBest(ctx, "zonk_best", points);
    return;
  }
  const def = zonkLevelDef(s.level ?? 1)!;
  const target = s.target ?? def.target;
  const points = s.total ?? 0;
  if (s.reached && s.prize) {
    // (games from before the prize moved to the end) the prize was paid when the target was reached; going on changed only the points (for the day record)
    s.roll = [];
    s.ask = false;
    g.status = "done";
    await setGameBest(ctx, "zonk_best", points);
    g.result = { outcome: "win", title: `Уровень ${def.level} пройден: ${points} очков`, reward: s.prize?.reward ?? null, points, won: true, xp: s.prize?.xp ?? def.winXp };
    await save(ctx, g);
    return;
  }
  // giving up after the target was reached ends the game as it stands: still at the target — passed
  const won = (!gaveUp || !!s.reached) && points >= target;
  // a won zonk: a few craft parts on top
  const pay = won ? def.win : def.fail;
  const xp = won ? def.winXp : ZONK_FAIL_XP;
  const reward = isEmpty(pay) ? null : await grantReward(ctx, pay, `game:zonk:${def.level}:${won ? "win" : "fail"}:${points}`);
  await ctx.q.query("UPDATE players SET zonk_xp = zonk_xp + $2 WHERE id=$1", [ctx.pid, xp]);
  await addGameWeekly(ctx, "zonk", xp);
  if (!gaveUp || won) await setGameBest(ctx, "zonk_best", points);
  s.roll = [];
  g.status = "done";
  g.result = won
    ? { outcome: "win", title: `Уровень ${def.level} пройден: ${points} из ${target}`, reward, points, won, xp }
    : { outcome: gaveUp ? "gave_up" : points > 0 ? "short" : "zonk", title: gaveUp ? `Сдался на ${points} из ${target}` : `Не хватило: ${points} из ${target}`, reward, points, won, xp };
  await save(ctx, g);
}

/** The next attempt (a fresh roll of six); a roll without points burns that attempt at once. After the last one — the end. */
async function nextZonkRound(ctx: Ctx, g: GameRow) {
  const s = g.state as ZonkState;
  for (;;) {
    s.round = (s.round ?? 1) + 1;
    s.turn = 0;
    s.left = ZONK_DICE;
    s.history = [];
    if (s.round > (s.rounds ?? ZONK_ROUNDS)) {
      s.round = s.rounds ?? ZONK_ROUNDS;
      return finishZonk(ctx, g);
    }
    s.roll = Array.from({ length: ZONK_DICE }, () => die(ctx.rng));
    if (zonkHasScore(s.roll)) return save(ctx, g);
    // a roll without points: the attempt burns; the dice that fell stay in «last» so the board can show them
    s.last = { points: contPenalty(s), zonk: true, roll: s.roll };
    s.scores = [...(s.scores ?? []), { points: 0, zonk: true }];
  }
}

/** Keep the chosen dice (they must all score), then roll the rest or write the attempt's points down. */
export async function zonkMove(ctx: Ctx, pick: number[], then: "roll" | "bank") {
  const g = await activeGame(ctx.q, ctx.pid, "zonk");
  if (!g) throw new GameError("no_game", "Партия не начата");
  const s = g.state as ZonkState;
  if (s.ask) throw new GameError("zonk_ask", "Цель набрана — выбери: закончить или продолжить");
  const idx = [...new Set(pick)];
  if (!idx.length || idx.length !== pick.length || idx.some((i) => !Number.isInteger(i) || i < 0 || i >= s.roll.length)) throw new GameError("bad_pick", "Выбери кости");
  const kept = idx.map((i) => s.roll[i]);
  const pts = zonkScore(kept);
  if (pts === null) throw new GameError("bad_pick", "Откладывать можно только очковые кости");
  // the achievements «Зонк: комбинации»: every combination put aside counts
  for (const c of zonkCombos(kept)) await bump(ctx.q, ctx.pid, `zonk:${c}`, 1);
  if (then === "bank" && s.turn + pts < ZONK_BANK_MIN) throw new GameError("bank_min", `Сохранить можно от ${ZONK_BANK_MIN} очков — бросай дальше`);
  s.turn += pts;
  s.history.push({ kept, points: pts });
  s.left -= kept.length;
  if (s.left <= 0) s.left = ZONK_DICE; // all six scored: roll all six again
  if (then === "bank") {
    s.total = (s.total ?? 0) + s.turn;
    s.zRow = 0;
    s.last = { points: s.turn, zonk: false };
    s.scores = [...(s.scores ?? []), { points: s.turn, zonk: false }];
    // the target reached: the player chooses — «Закончить» (the prize now) or «Продолжить» at his own risk: the prize is
    // paid at the end only if the points are still at the target then
    if (!s.reached && !s.duel && (s.total ?? 0) >= (s.target ?? zonkLevelDef(s.level ?? 1)!.target)) {
      s.reached = true;
      if ((s.round ?? 1) >= (s.rounds ?? ZONK_ROUNDS)) await finishZonk(ctx, g);
      else { s.ask = true; await nextZonkRound(ctx, g); }
    } else await nextZonkRound(ctx, g);
  } else {
    s.roll = Array.from({ length: s.left }, () => die(ctx.rng));
    if (!zonkHasScore(s.roll)) {
      s.last = { points: s.turn + contPenalty(s), zonk: true, roll: s.roll };
      s.scores = [...(s.scores ?? []), { points: s.turn, zonk: true }];
      await nextZonkRound(ctx, g);
    } else await save(ctx, g);
  }
  return viewOf(g);
}


/** After the target: «Закончить» ends the game, «Продолжить» plays the attempts left (each zonk −ZONK_CONT_PENALTY). */
export async function zonkChoice(ctx: Ctx, go: "end" | "continue") {
  const g = await activeGame(ctx.q, ctx.pid, "zonk");
  if (!g) throw new GameError("no_game", "Партия не начата");
  const s = g.state as ZonkState;
  if (!s.ask) throw new GameError("zonk_no_ask", "Сейчас выбирать нечего");
  if (go === "end") await finishZonk(ctx, g);
  else {
    s.ask = false;
    s.cont = true;
    await save(ctx, g);
  }
  return viewOf(g);
}

/** Hints in zonk: every game starts without them; switching them on costs ZONK_HINT_PRICE once a game, then free on/off. */
export const ZONK_HINT_PRICE = { currency: "RUB" as const, amount: 2 };
export async function zonkHints(ctx: Ctx, on: boolean) {
  const g = await activeGame(ctx.q, ctx.pid, "zonk");
  if (!g) throw new GameError("no_game", "Партия не начата");
  const s = g.state as ZonkState;
  if (on && !s.hintsPaid) {
    await takeMoney(ctx, ZONK_HINT_PRICE.currency, ZONK_HINT_PRICE.amount, `game:zonk:hints:${g.id}`);
    s.hintsPaid = true;
  }
  s.hints = on;
  await save(ctx, g);
  return viewOf(g);
}

/** «Сдаться»: the game ends now as not passed (the consolation and 1 xp). */
export async function zonkGiveUp(ctx: Ctx) {
  const g = await activeGame(ctx.q, ctx.pid, "zonk");
  if (!g) throw new GameError("no_game", "Партия не начата");
  await finishZonk(ctx, g, true);
  return viewOf(g);
}

/* ---------------- upgrader ---------------- */
interface UpRow { id: number; item_id: string; value: number }

/** The player's upgraded things (each one is its own unit with its own price). */
/** free upgrader spins left today, and the price of a paid one */
export async function upgradeSpinsView(q: Queryable, pid: number, now: number) {
  const [r] = await q.query<{ n: number }>("SELECT n FROM upgrade_spins WHERE player_id=$1 AND day=$2", [pid, moscowDay(now)]);
  return { freeLeft: Math.max(0, UPGRADE_RULES.freePerDay - Number(r?.n ?? 0)), freePerDay: UPGRADE_RULES.freePerDay, price: UPGRADE_RULES.price };
}

export async function upgradedView(q: Queryable, pid: number) {
  const rows = await q.query<UpRow>("SELECT id, item_id, value FROM upgraded_items WHERE player_id=$1 ORDER BY value DESC, id", [pid]);
  return rows.map((r) => ({ uid: r.id, itemId: r.item_id, value: Number(r.value) }));
}

async function takeUpgraded(ctx: Ctx, uid: number): Promise<UpRow> {
  const [r] = await ctx.q.query<UpRow>("DELETE FROM upgraded_items WHERE id=$1 AND player_id=$2 RETURNING id, item_id, value", [uid, ctx.pid]);
  if (!r) throw new GameError("no_item", "Этой улучшенной вещи уже нет");
  await ledger(ctx, "upgraded", r.item_id, -1, `up:${uid}:${r.value}`);
  return r;
}

/**
 * Upgrader: the stake is qty of a plain thing or one upgraded thing; the mode is ×2/×4/×8 or a chance 15/30/70%.
 * A win gives an upgraded thing worth stake × multiplier; the stake is gone either way.
 */
export async function upgrade(ctx: Ctx, stake: { item?: string; qty?: number; uid?: number }, modeId: string) {
  const mode = upgradeMode(modeId);
  if (!mode) throw new GameError("bad_upgrade", "Выбери множитель или шанс");
  // the spin itself: free while the day's free spins last, then UPGRADE_RULES.price
  const day = moscowDay(ctx.now);
  const [sp] = await ctx.q.query<{ n: number }>("SELECT n FROM upgrade_spins WHERE player_id=$1 AND day=$2 FOR UPDATE", [ctx.pid, day]);
  const paid = Number(sp?.n ?? 0) >= UPGRADE_RULES.freePerDay;
  if (paid) await takeMoney(ctx, UPGRADE_RULES.price.currency, UPGRADE_RULES.price.amount, "upgrade:spin");
  await ctx.q.query(
    "INSERT INTO upgrade_spins (player_id, day, n) VALUES ($1,$2,1) ON CONFLICT (player_id, day) DO UPDATE SET n = upgrade_spins.n + 1",
    [ctx.pid, day],
  );
  let value: number;
  let from: string;
  if (stake.uid !== undefined) {
    const r = await takeUpgraded(ctx, stake.uid);
    value = Number(r.value);
    from = r.item_id;
  } else {
    const id = stake.item ?? "";
    const qty = stake.qty ?? 1;
    if (!ITEM_VALUES[id]) throw new GameError("bad_upgrade", "Это нельзя поставить");
    if (!Number.isInteger(qty) || qty < 1 || qty > 9999) throw new GameError("bad_qty", "Некорректное количество");
    if ((await itemQty(ctx.q, ctx.pid, id)) < qty) throw new GameError("no_item", `Не хватает: ${itemById(id)?.name ?? id}`);
    await takeItem(ctx, id, qty, `upgrade:${mode.id}`);
    value = ITEM_VALUES[id] * qty;
    from = id;
  }
  const chance = upgradeChanceOf(mode.mult);
  const newValue = upgradeValue(value, mode.mult);
  const target = upgradeTarget(newValue);
  const roll = ctx.rng();
  const won = roll < chance;
  let uid: number | null = null;
  if (won) {
    const [row] = await ctx.q.query<{ id: number }>("INSERT INTO upgraded_items (player_id, item_id, value, created_at) VALUES ($1,$2,$3,$4) RETURNING id", [ctx.pid, target, newValue, new Date(ctx.now)]);
    uid = row.id;
    await ledger(ctx, "upgraded", target, 1, `up:${uid}:${newValue}`);
  }
  return { won, chance, roll: Math.round(roll * 10000) / 10000, mode: mode.id, from, stakeValue: value, value: newValue, target, uid, paid };
}

/** An upgraded thing sold for its own price. */
export async function sellUpgraded(ctx: Ctx, uid: number) {
  const r = await takeUpgraded(ctx, uid);
  const got = await addMoney(ctx, "RUB", Number(r.value), `sell-up:${r.item_id}`);
  return { uid, itemId: r.item_id, got };
}

/** Back to a plain thing: a weapon goes into the fight stack, an energy drink is drunk right away. */
export async function takeUpgradedOut(ctx: Ctx, uid: number, use: boolean) {
  // an upgraded weapon can only be sold (it no longer goes back into the fight)
  const [row] = await ctx.q.query<{ item_id: string }>("SELECT item_id FROM upgraded_items WHERE id=$1 AND player_id=$2", [uid, ctx.pid]);
  if (row && !itemById(row.item_id)?.use) throw new GameError("sell_only", "Улучшенное оружие можно только продать");
  const r = await takeUpgraded(ctx, uid);
  const added = await addItem(ctx, r.item_id, 1, `up-take:${uid}`);
  if (added < 1) throw new GameError("stack_full", "Нет места в инвентаре");
  const def = itemById(r.item_id);
  if (use && def?.use) return { uid, itemId: r.item_id, used: await useItem(ctx, r.item_id) };
  return { uid, itemId: r.item_id };
}

/* ---------------- poker ---------------- */
async function pokerPlaysToday(q: Queryable, pid: number, now: number) {
  const [r] = await q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM games WHERE player_id=$1 AND kind='poker' AND day=$2 AND paid", [pid, moscowDay(now)]);
  return Number(r?.n ?? 0);
}

interface PokerState { cards: Card[]; deck: Card[]; swaps: number; swapped: number[]; free?: boolean }

/** the day's free hands played already (not paid, marked free) */
async function pokerFreeToday(q: Queryable, pid: number, now: number) {
  const [r] = await q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM games WHERE player_id=$1 AND kind='poker' AND day=$2 AND NOT paid AND state->>'free' = 'true'", [pid, moscowDay(now)]);
  return Number(r?.n ?? 0);
}

async function activePoker(q: Queryable, pid: number) {
  const [g] = await q.query<{ id: number; state: PokerState }>("SELECT id, state FROM games WHERE player_id=$1 AND kind='poker' AND status='active' ORDER BY id DESC LIMIT 1", [pid]);
  return g ?? null;
}
/** a hand still waiting for its swaps: the cards, the swaps left and what they make now */
function pokerDrawView(id: number, st: PokerState) {
  const { hand, used } = pokerHand(st.cards);
  return { id, cards: st.cards, swapsLeft: st.swaps, swapped: st.swapped, hand, used };
}

/** hands left today, the price, the poker experience and level, the swaps the level gives, a hand not finished yet */
export async function pokerView(q: Queryable, pid: number, now: number) {
  const [p] = await q.query<{ poker_xp: number; poker_reset_day: string | null; poker_resets: number }>("SELECT poker_xp, poker_reset_day, poker_resets FROM players WHERE id=$1", [pid]);
  const xp = Number(p?.poker_xp ?? 0);
  const played = await pokerPlaysToday(q, pid, now);
  const lv = pokerLevel(xp);
  const open = await activePoker(q, pid);
  const resets = pokerResetsToday(p, now);
  // perDay 0 would mean no daily limit; every bought reset adds another perDay hands
  const left = POKER_RULES.perDay > 0 ? Math.max(0, POKER_RULES.perDay * (1 + resets) - played) : 9999;
  const chips = await itemQty(q, pid, POKER_CHIP);
  const free = Math.max(0, POKER_FREE - (await pokerFreeToday(q, pid, now)));
  return {
    left, played, free, freePerDay: POKER_FREE, perDay: POKER_RULES.perDay, price: POKER_RULES.price, chips, xp, ...lv, cheats: pokerCheats(lv.level), active: open ? pokerDrawView(open.id, open.state) : null,
    resets, resetsMax: POKER_RESET.perDay, resetPrice: POKER_RESET.price,
    stickers: await itemQty(q, pid, POKER_STICKER), cases: POKER_CASES,
    // the one-of-a-kind prizes the player has already: a repeat of their hand pays gold bars instead (the table shows it)
    owned: {
      keys: (await itemQty(q, pid, "keys-bundle")) > 0,
      raven: (await itemQty(q, pid, "raven")) > 0,
    },
  };
}

const pokerResetsToday = (p: { poker_reset_day: string | null; poker_resets: number } | undefined, now: number) =>
  p?.poker_reset_day === moscowDay(now) ? Number(p.poker_resets) : 0;

/** a poker case for stickers: authority, roubles, dollars, with POKER_CASE_TATTOO a missing piece of its set, now and then a нычка */
export async function openPokerCase(ctx: Ctx, n: number) {
  const c = POKER_CASES.find((x) => x.n === n);
  if (!c) throw new GameError("bad_request", "Нет такого чемодана", 400);
  if ((await itemQty(ctx.q, ctx.pid, POKER_STICKER)) < c.price) throw new GameError("no_stickers", `Нужно ${c.price} стикеров`);
  await takeItem(ctx, POKER_STICKER, c.price, `poker_case:${n}`);
  const r = (lo: number, hi: number) => lo + Math.floor(ctx.rng() * (hi - lo + 1));
  const items: { id: string; qty: number }[] = [];
  let tattoo: string | null = null;
  if (ctx.rng() < POKER_CASE_TATTOO) {
    const all = TATTOO_SETS.find((s) => s.id === c.set)?.pieces.map((p) => p.id) ?? [];
    const own = new Set((await ctx.q.query<{ item_id: string }>("SELECT item_id FROM inventory WHERE player_id=$1 AND qty > 0 AND item_id = ANY($2)", [ctx.pid, all])).map((x) => x.item_id));
    const left = all.filter((x) => !own.has(x));
    if (left.length) { tattoo = left[Math.floor(ctx.rng() * left.length) % left.length]; items.push({ id: tattoo, qty: 1 }); }
  }
  if (ctx.rng() < POKER_CASE_STASH) items.push({ id: STASH_IDS[Math.floor(ctx.rng() * STASH_IDS.length) % STASH_IDS.length], qty: 1 });
  const reward = await grantReward(ctx, {
    xp: r(...POKER_CASE_XP), currencies: { RUB: r(...POKER_CASE_RUB), GOLD: r(...POKER_CASE_GOLD) }, ...(items.length ? { items } : {}),
  }, `poker_case:${n}`);
  return { case: n, tattoo, reward, poker: await pokerView(ctx.q, ctx.pid, ctx.now) };
}

/** «Сбросить лимит»: when today's hands are all played — another perDay hands for the price, up to POKER_RESET.perDay times a day */
export async function resetPokerLimit(ctx: Ctx) {
  const [p] = await ctx.q.query<{ poker_reset_day: string | null; poker_resets: number }>("SELECT poker_reset_day, poker_resets FROM players WHERE id=$1 FOR UPDATE", [ctx.pid]);
  const resets = pokerResetsToday(p, ctx.now);
  if (resets >= POKER_RESET.perDay) throw new GameError("poker_resets_max", `Сегодня лимит уже сброшен ${POKER_RESET.perDay} раза — новые раздачи после полуночи`);
  if ((await pokerPlaysToday(ctx.q, ctx.pid, ctx.now)) < POKER_RULES.perDay * (1 + resets)) throw new GameError("poker_has_left", "Раздачи на сегодня ещё есть");
  await takeMoney(ctx, POKER_RESET.price.currency, POKER_RESET.price.amount, "poker_reset");
  await ctx.q.query("UPDATE players SET poker_reset_day=$2, poker_resets=$3 WHERE id=$1", [ctx.pid, moscowDay(ctx.now), resets + 1]);
  return { poker: await pokerView(ctx.q, ctx.pid, ctx.now) };
}

/** The hand is counted: the combination pays (more with the poker level) and gives poker xp. */
async function settlePoker(ctx: Ctx, gameId: number | null, cards: Card[], swapped: number[], chip = false, free = false) {
  const [p] = await ctx.q.query<{ poker_xp: number }>("SELECT poker_xp FROM players WHERE id=$1", [ctx.pid]);
  const { hand, used } = pokerHand(cards);
  const def = pokerHandDef(hand);
  const before = pokerLevel(Number(p?.poker_xp ?? 0));
  // the keys and «Ворон» are one of a kind: had (or promised) already — gold bars instead
  const one = (def.pay.items ?? []).find((x) => x.id === "keys-bundle" || x.id === "raven");
  const unique = def.promise
    ? (await ctx.q.query("SELECT 1 FROM promises WHERE player_id=$1 AND what=$2", [ctx.pid, def.promise])).length > 0
    : !!one && (await itemQty(ctx.q, ctx.pid, one.id)) > 0;
  const repeat = !!def.repeat && unique;
  const base = repeat ? def.repeat! : pokerPay(hand, before.level);
  // a paying hand: a craft part or two on top
  const pay = base;
  const reward = isEmpty(pay) ? null : await grantReward(ctx, pay, `game:poker:${hand}`);
  // a prize not in the game yet (the royal flush's «Ворон»): promised, given when it comes
  if (def.promise && !repeat) await ctx.q.query("INSERT INTO promises (player_id, what, created_at) VALUES ($1,$2,$3)", [ctx.pid, def.promise, new Date(ctx.now)]);
  const [u] = await ctx.q.query<{ poker_xp: number }>("UPDATE players SET poker_xp = poker_xp + $2 WHERE id=$1 RETURNING poker_xp", [ctx.pid, def.xp]);
  await addGameWeekly(ctx, "poker", def.xp);
  await setGameBest(ctx, "poker_best", pokerRank(hand));
  const after = pokerLevel(Number(u.poker_xp));
  const result: GameResult = { outcome: hand, title: def.name, reward };
  if (gameId === null) {
    await ctx.q.query(
      "INSERT INTO games (player_id, kind, day, paid, status, state, result, created_at, updated_at) VALUES ($1,'poker',$2,$6,'done',$3,$4,$5,$5)",
      [ctx.pid, moscowDay(ctx.now), JSON.stringify(free ? { cards, free } : { cards }), JSON.stringify(result), new Date(ctx.now), !chip && !free],
    );
  } else {
    await ctx.q.query("UPDATE games SET status='done', state=$2, result=$3, updated_at=$4 WHERE id=$1", [gameId, JSON.stringify(free ? { cards, swapped, free } : { cards, swapped }), JSON.stringify(result), new Date(ctx.now)]);
  }
  return { kind: "poker" as const, phase: "done" as const, cards, swapped, swapsLeft: 0, hand, used, title: def.name, reward, gainedXp: def.xp, levelUp: after.level > before.level, poker: await pokerView(ctx.q, ctx.pid, ctx.now) };
}

/**
 * One paid hand: five cards at once. From poker level 20 the hand waits for the swaps (poker_swap / poker_stand);
 * below it the combination is counted right away.
 */
export async function playPoker(ctx: Ctx, chip = false) {
  // one hand at a time per player, so the daily limit holds
  const [p] = await ctx.q.query<{ poker_xp: number }>("SELECT poker_xp FROM players WHERE id=$1 FOR UPDATE", [ctx.pid]);
  if (await activePoker(ctx.q, ctx.pid)) throw new GameError("poker_open", "Сначала доиграй раздачу");
  // the day's free hands go first (no money, outside the limit)
  const free = !chip && (await pokerFreeToday(ctx.q, ctx.pid, ctx.now)) < POKER_FREE;
  // the daily limit is for the hands paid with money; a chip hand can be played over it
  if (!chip && !free && POKER_RULES.perDay > 0) {
    const [r] = await ctx.q.query<{ poker_reset_day: string | null; poker_resets: number }>("SELECT poker_reset_day, poker_resets FROM players WHERE id=$1", [ctx.pid]);
    const limit = POKER_RULES.perDay * (1 + pokerResetsToday(r, ctx.now));
    if ((await pokerPlaysToday(ctx.q, ctx.pid, ctx.now)) >= limit) throw new GameError("poker_limit", `На сегодня все ${limit} раздач сыграны`);
  }
  // a «Фишка» from the yard pays for the hand instead of the money
  if (chip) {
    if ((await itemQty(ctx.q, ctx.pid, POKER_CHIP)) <= 0) throw new GameError("no_chip", "Фишек нет — они выпадают из кейса у барыги, в чашках колеса удачи и за задания");
    await takeItem(ctx, POKER_CHIP, 1, "game:poker");
  } else if (!free) await takeMoney(ctx, POKER_RULES.price.currency, POKER_RULES.price.amount, "game:poker");
  const deck = shuffled(ctx.rng);
  const cards = deck.slice(0, 5);
  const swaps = pokerCheats(pokerLevel(Number(p?.poker_xp ?? 0)).level);
  if (swaps <= 0) return settlePoker(ctx, null, cards, [], chip, free);
  const st: PokerState = { cards, deck: deck.slice(5, 5 + swaps), swaps, swapped: [], ...(free ? { free } : {}) };
  const [row] = await ctx.q.query<{ id: number }>(
    "INSERT INTO games (player_id, kind, day, paid, status, state, created_at, updated_at) VALUES ($1,'poker',$2,$5,'active',$3,$4,$4) RETURNING id",
    [ctx.pid, moscowDay(ctx.now), JSON.stringify(st), new Date(ctx.now), !chip && !free],
  );
  return { kind: "poker" as const, phase: "draw" as const, ...pokerDrawView(row.id, st), poker: await pokerView(ctx.q, ctx.pid, ctx.now) };
}

/** Шулерство: the card at `index` goes, the next one from the deck takes its place; the hand is counted by poker_stand. */
export async function pokerSwap(ctx: Ctx, index: number) {
  await ctx.q.query("SELECT id FROM players WHERE id=$1 FOR UPDATE", [ctx.pid]);
  const g = await activePoker(ctx.q, ctx.pid);
  if (!g) throw new GameError("no_game", "Раздача не начата");
  const st = g.state;
  if (!Number.isInteger(index) || index < 0 || index >= st.cards.length) throw new GameError("bad_card", "Выбери карту");
  if (st.swaps <= 0 || !st.deck.length) throw new GameError("no_swaps", "Замен больше нет");
  st.cards = st.cards.map((c, i) => (i === index ? st.deck[0] : c));
  st.deck = st.deck.slice(1);
  st.swaps -= 1;
  st.swapped = [...st.swapped, index];
  // even the last swap does not count the hand: the player sees the new card first and opens with poker_stand
  await ctx.q.query("UPDATE games SET state=$2, updated_at=$3 WHERE id=$1", [g.id, JSON.stringify(st), new Date(ctx.now)]);
  return { kind: "poker" as const, phase: "draw" as const, ...pokerDrawView(g.id, st), poker: await pokerView(ctx.q, ctx.pid, ctx.now) };
}

/** Keep the cards as they are: the hand is counted. */
export async function pokerStand(ctx: Ctx) {
  await ctx.q.query("SELECT id FROM players WHERE id=$1 FOR UPDATE", [ctx.pid]);
  const g = await activePoker(ctx.q, ctx.pid);
  if (!g) throw new GameError("no_game", "Раздача не начата");
  return settlePoker(ctx, g.id, g.state.cards, g.state.swapped, false, !!g.state.free);
}

/** a zonk bag (content/games.ts ZONK_BAGS): its matches for a ZONK_BAG_TATTOO_CHANCE of a piece of its set not got yet;
 *  the set all got — ZONK_BAG_DONE papirosы and teeth */
export async function zonkBagOpen(ctx: Ctx, id: string) {
  const bag = ZONK_BAGS.find((b) => b.id === id);
  if (!bag) throw new GameError("bad_request", "Нет такого мешочка", 400);
  if ((await itemQty(ctx.q, ctx.pid, ZONK_MATCHES)) < bag.price) throw new GameError("no_matches", `Нужно ${bag.price} спичек`);
  await takeItem(ctx, ZONK_MATCHES, bag.price, `zonk_bag:${bag.id}`);
  const set = TATTOO_SETS.find((s) => s.id === bag.set);
  const all = set ? set.pieces.map((p) => p.id) : [];
  const own = new Set((await ctx.q.query<{ item_id: string }>("SELECT item_id FROM inventory WHERE player_id=$1 AND qty > 0 AND item_id = ANY($2)", [ctx.pid, all])).map((x) => x.item_id));
  const left = all.filter((x) => !own.has(x));
  const between = ([a, b]: readonly [number, number]) => a + (Math.floor(ctx.rng() * (b - a + 1)) % (b - a + 1));
  const loot: Reward = mergeRewards({ xp: between(ZONK_BAG_LOOT.xp), currencies: { PAP: between(ZONK_BAG_LOOT.PAP) } },
    ...Array.from({ length: between(ZONK_BAG_LOOT.stash) }, () => ({ items: [{ id: STASH_IDS[Math.floor(ctx.rng() * STASH_IDS.length) % STASH_IDS.length], qty: 1 }] })));
  let tattoo: string | null = null;
  if (!left.length) loot.currencies = { ...loot.currencies, PAP: (loot.currencies?.PAP ?? 0) + ZONK_BAG_DONE.PAP, TOOTH: ZONK_BAG_DONE.TOOTH };
  else if (ctx.rng() < ZONK_BAG_TATTOO_CHANCE) {
    tattoo = left[Math.floor(ctx.rng() * left.length) % left.length];
    loot.items = [...(loot.items ?? []), { id: tattoo, qty: 1 }];
  }
  const reward = await grantReward(ctx, loot, `zonk_bag:${bag.id}`);
  return { bag: bag.id, tattoo, reward, matches: await itemQty(ctx.q, ctx.pid, ZONK_MATCHES) };
}
