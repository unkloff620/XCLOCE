import { talentDamageOf } from "./talent-progress.ts";
/*
 * «Крафт» (content/craft.ts): the stash of CRAFT_BOXES cells (player_craft_box), putting a thing in / taking it out,
 * making a thing from its recipe. What lies in the stash gives its bonus: the energy limit and the biceps go onto the
 * players row with the talents' (home.ts syncTalentExtras), the weapon damage with the sets' (collection.ts
 * setBonuses), the minutes to a boss fight in combat.ts startFight.
 */
import { GameError, type Queryable } from "../db.ts";
import { addItem, ledger, moscowDay, takeItem, takeMoney, type Ctx } from "../core.ts";
import { TOOLBOX_DISC_GRACE, TOOLBOX_DISC_MS, rollToolbox, rollToolboxDiscount, toolboxPrice } from "../../content/toolbox.ts";
import { countersOf, setTo } from "./counters.ts";
import { DEALER_STOCK, PART_TOKEN, dealerParts } from "../../content/craft-drops.ts";
import { CRAFT_ACID, CRAFT_BOXES, CRAFT_BOX_PRICES, CRAFT_BOX_TALENTS, CRAFT_BOOST, CRAFT_ITEMS_3, craftBonusOf, craftById, craftBoxesOpen } from "../../content/craft.ts";
import { talentsForDamage } from "../../content/talents.ts";
import { syncTalentExtras } from "./home.ts";

/** the stash: CRAFT_BOXES cells, an item id or null */
export async function craftBoxes(q: Queryable, pid: number): Promise<(string | null)[]> {
  const rows = await q.query<{ slot: number; item_id: string }>("SELECT slot, item_id FROM player_craft_box WHERE player_id=$1", [pid]);
  const out: (string | null)[] = Array.from({ length: CRAFT_BOXES }, () => null);
  for (const r of rows) if (r.slot >= 0 && r.slot < CRAFT_BOXES) out[r.slot] = r.item_id;
  return out;
}
export async function craftBonus(q: Queryable, pid: number) {
  return craftBonusOf(await craftBoxes(q, pid));
}

/** one of the thing goes from the store into a cell (the given one when empty, else the first empty) */
export async function craftPut(ctx: Ctx, itemId: string, slot?: number) {
  const def = craftById(itemId);
  if (!def) throw new GameError("bad_item", "Это нельзя заныкать");
  const boxes = await craftBoxes(ctx.q, ctx.pid);
  // the cells bought so far (they become available with the talents, then are bought in order)
  const open = await craftBoxesBought(ctx.q, ctx.pid);
  if (slot !== undefined && slot >= open) throw new GameError("box_locked", "Эта ячейка ещё закрыта");
  // dropped onto a taken cell: the thing there goes back to the store and this one takes its place
  const swap = slot !== undefined && slot >= 0 && slot < CRAFT_BOXES && !!boxes[slot];
  if (swap && boxes[slot!] === def.id) throw new GameError("same_item", "Здесь уже лежит эта вещь");
  const at = slot !== undefined && slot >= 0 && slot < CRAFT_BOXES && (swap || !boxes[slot]) ? slot : boxes.findIndex((b, i) => !b && i < open);
  if (at < 0) throw new GameError("boxes_full", open ? "Все открытые ячейки заняты — вытащи что-нибудь" : "Сначала открой ячейку");
  await takeItem(ctx, def.id, 1, "craft-put");
  if (swap) {
    const [old] = await ctx.q.query<{ item_id: string }>("DELETE FROM player_craft_box WHERE player_id=$1 AND slot=$2 RETURNING item_id", [ctx.pid, at]);
    if (old) await addItem(ctx, old.item_id, 1, "craft-swap");
  }
  await ctx.q.query("INSERT INTO player_craft_box (player_id, slot, item_id) VALUES ($1,$2,$3)", [ctx.pid, at, def.id]);
  await syncTalentExtras(ctx.q, ctx.pid);
  return { slot: at, itemId: def.id };
}

/** the thing in a cell goes back to the store */
export async function craftTake(ctx: Ctx, slot: number) {
  const [r] = await ctx.q.query<{ item_id: string }>("DELETE FROM player_craft_box WHERE player_id=$1 AND slot=$2 RETURNING item_id", [ctx.pid, slot]);
  if (!r) throw new GameError("empty_box", "Ячейка пустая");
  await addItem(ctx, r.item_id, 1, "craft-take");
  await syncTalentExtras(ctx.q, ctx.pid);
  return { slot, itemId: r.item_id };
}

/** makes one thing: every part of its recipe is taken, the thing goes to the store */
export async function craftMake(ctx: Ctx, itemId: string) {
  const def = craftById(itemId);
  if (!def?.recipe) throw new GameError("bad_recipe", "Это не собирается");
  for (const r of def.recipe) await takeItem(ctx, r.id, r.qty, `craft:${def.id}`);
  const got = await addItem(ctx, def.id, 1, "craft");
  if (!got) throw new GameError("full", "Больше не влезет");
  await ledger(ctx, "craft", def.id, 1, "craft");
  return { itemId: def.id };
}

/** how many stash cells the player has opened (bought) */
export async function craftBoxesBought(q: Queryable, pid: number): Promise<number> {
  const [r] = await q.query<{ craft_boxes: number }>("SELECT craft_boxes FROM players WHERE id=$1", [pid]);
  return Math.min(CRAFT_BOXES, Number(r?.craft_boxes ?? 0));
}

/** opens the next cell: it must be available by the talents earned; paid in roubles (CRAFT_BOX_PRICES) */
export async function craftBoxBuy(ctx: Ctx) {
  const bought = await craftBoxesBought(ctx.q, ctx.pid);
  if (bought >= CRAFT_BOXES) throw new GameError("all_open", "Все ячейки уже открыты");
  if (craftBoxesOpen(talentsForDamage(await talentDamageOf(ctx.q, ctx.pid))) <= bought) {
    throw new GameError("need_talents", `Эта ячейка откроется, когда будет ${CRAFT_BOX_TALENTS[bought]} талантов`);
  }
  const price = CRAFT_BOX_PRICES[bought];
  await takeMoney(ctx, "RUB", price, `craft-box:${bought}`);
  const [r] = await ctx.q.query<{ craft_boxes: number }>("UPDATE players SET craft_boxes = craft_boxes + 1 WHERE id=$1 AND craft_boxes=$2 RETURNING craft_boxes", [ctx.pid, bought]);
  if (!r) throw new GameError("conflict", "Ячейка уже открыта, обнови экран");
  return { slot: bought, price, open: Number(r.craft_boxes) };
}

/** the dealer and the scheme no longer sell parts (the user 2026-11-24; the code kept for a quick turn back) */
const DEALER_SELLS = true as boolean;
/** the dealer in the garage today: DEALER_OFFERS parts, DEALER_STOCK of each for every player, PART_TOKEN tokens a part */
export async function dealerView(q: Queryable, pid: number, now: number) {
  // parts are not sold any more (the user 2026-11-24): for tokens they come out of the toolbox in the shop
  if (DEALER_SELLS) return [] as { id: string; price: number; currency: "TOKEN"; left: number }[];
  const day = moscowDay(now);
  const ids = dealerParts(day);
  const rows = await q.query<{ key: string; n: number }>("SELECT key, SUM(delta)::int AS n FROM ledger WHERE player_id=$1 AND kind='item' AND reason=$2 GROUP BY key", [pid, `dealer:${day}`]);
  const bought = new Map(rows.map((r) => [r.key, Number(r.n)]));
  return ids.map((id) => ({ id, price: PART_TOKEN, currency: "TOKEN" as const, left: Math.max(0, DEALER_STOCK - (bought.get(id) ?? 0)) }));
}
/** «Купить» in the scheme: the missing parts of a recipe for метро tokens (PART_TOKEN a part) */
export async function partBuy(ctx: Ctx, itemId: string, want: number) {
  if (DEALER_SELLS) throw new GameError("not_sold", "Детали больше не продаются — крути строительный ящик в магазине");
  const def = craftById(itemId);
  if (!def || def.level !== 0) throw new GameError("bad_item", "Купить можно только детали");
  if (!Number.isInteger(want) || want < 1 || want > 100) throw new GameError("bad_qty", "Некорректное количество");
  const price = PART_TOKEN;
  await takeMoney(ctx, "TOKEN", price * want, `part-buy:${def.id}`);
  const got = await addItem(ctx, def.id, want, "part-buy");
  return { itemId: def.id, qty: got, paid: price * want };
}

export async function dealerBuy(ctx: Ctx, itemId: string, want: number) {
  if (DEALER_SELLS) throw new GameError("not_sold", "Детали больше не продаются — крути строительный ящик в магазине");
  const offer = (await dealerView(ctx.q, ctx.pid, ctx.now)).find((o) => o.id === itemId);
  if (!offer) throw new GameError("not_sold", "Сегодня барыга этим не торгует");
  const qty = Math.max(1, Math.min(offer.left, Math.floor(want)));
  if (offer.left < 1) throw new GameError("sold_out", "На сегодня кончилось — завтра будет другое");
  await takeMoney(ctx, "TOKEN", offer.price * qty, `dealer:${itemId}`);
  const got = await addItem(ctx, itemId, qty, `dealer:${moscowDay(ctx.now)}`);
  return { itemId, qty: got, paid: offer.price * qty };
}

/** «Строительный ящик» (content/toolbox.ts): one spin — TOOLBOX_PRICE tokens for a random part */
export async function toolboxSpin(ctx: Ctx) {
  // the discount the last spin rolled, while its minute lasts; then a new one for the next spin
  const d = await toolboxDiscount(ctx.q, ctx.pid, ctx.now);
  const price = toolboxPrice(d?.pct ?? 0);
  if (price > 0) await takeMoney(ctx, "TOKEN", price, "toolbox");
  const id = rollToolbox(ctx.rng);
  await addItem(ctx, id, 1, "toolbox");
  const pct = rollToolboxDiscount(ctx.rng);
  const until = ctx.now + TOOLBOX_DISC_MS + TOOLBOX_DISC_GRACE;
  await setTo(ctx.q, ctx.pid, "tb_disc", pct);
  await setTo(ctx.q, ctx.pid, "tb_until", until);
  return { itemId: id, paid: price, discount: { pct, until } };
}

/** the discount on the next spin of «Строительный ящик», if its time is not out */
export async function toolboxDiscount(q: Queryable, pid: number, now: number): Promise<{ pct: number; until: number } | null> {
  const c = await countersOf(q, pid);
  const until = c.tb_until ?? 0;
  return until > now && (c.tb_disc ?? 0) > 0 ? { pct: c.tb_disc, until } : null;
}

/** takes a level-1/2 thing apart: about 40% of each ingredient comes back (at random), the thing is gone */
export async function craftSplit(ctx: Ctx, itemId: string) {
  const def = craftById(itemId);
  if (!def?.recipe || def.level > 2) throw new GameError("bad_item", "Это не разбирается");
  await takeItem(ctx, def.id, 1, "craft-split");
  const back: { id: string; qty: number }[] = [];
  for (const r of def.recipe) {
    const n = Math.floor(r.qty * 0.4 + ctx.rng());
    if (n > 0) { await addItem(ctx, r.id, n, `craft-split:${def.id}`); back.push({ id: r.id, qty: n }); }
  }
  return { itemId: def.id, back };
}

/* ---------------- presets: saved layouts of the stash ---------------- */
export const CRAFT_PRESETS_MAX = 6;
export interface CraftPreset { id: number; name: string; boxes: (string | null)[] }

export async function craftPresets(q: Queryable, pid: number): Promise<CraftPreset[]> {
  const rows = await q.query<{ id: number; name: string; boxes: (string | null)[] }>("SELECT id, name, boxes FROM craft_presets WHERE player_id=$1 ORDER BY id", [pid]);
  return rows.map((r) => ({ id: Number(r.id), name: r.name, boxes: Array.isArray(r.boxes) ? r.boxes : [] }));
}

/** the stash as it is now saved under a name (a new preset, or over an old one with `id`) */
export async function craftPresetSave(ctx: Ctx, name: string, id?: number) {
  const nm = name.trim().replace(/\s+/g, " ").slice(0, 24);
  if (!nm) throw new GameError("bad_name", "Назови пресет");
  const boxes = await craftBoxes(ctx.q, ctx.pid);
  if (!boxes.some(Boolean)) throw new GameError("empty", "Ячейки пустые — нечего сохранять");
  if (id !== undefined) {
    const [r] = await ctx.q.query<{ id: number }>("UPDATE craft_presets SET name=$3, boxes=$4, at=$5 WHERE id=$1 AND player_id=$2 RETURNING id", [id, ctx.pid, nm, JSON.stringify(boxes), new Date(ctx.now)]);
    if (!r) throw new GameError("no_preset", "Пресет не найден");
    return { id, name: nm };
  }
  const [{ n }] = await ctx.q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM craft_presets WHERE player_id=$1", [ctx.pid]);
  if (n >= CRAFT_PRESETS_MAX) throw new GameError("presets_full", `Пресетов не больше ${CRAFT_PRESETS_MAX} — удали или перезапиши старый`);
  const [r] = await ctx.q.query<{ id: number }>("INSERT INTO craft_presets (player_id, name, boxes, at) VALUES ($1,$2,$3,$4) RETURNING id", [ctx.pid, nm, JSON.stringify(boxes), new Date(ctx.now)]);
  return { id: Number(r.id), name: nm };
}

export async function craftPresetDelete(ctx: Ctx, id: number) {
  await ctx.q.query("DELETE FROM craft_presets WHERE id=$1 AND player_id=$2", [id, ctx.pid]);
  return { id };
}

/**
 * Puts the preset's layout in: everything in the cells goes back to the store, then each cell takes its thing from
 * the store if there is one (a thing used up or a cell not bought — that cell stays empty; `missing` says how many).
 */
export async function craftPresetApply(ctx: Ctx, id: number) {
  const [p] = await ctx.q.query<{ name: string; boxes: (string | null)[] }>("SELECT name, boxes FROM craft_presets WHERE id=$1 AND player_id=$2", [id, ctx.pid]);
  if (!p) throw new GameError("no_preset", "Пресет не найден");
  const open = await craftBoxesBought(ctx.q, ctx.pid);
  const back = await ctx.q.query<{ item_id: string }>("DELETE FROM player_craft_box WHERE player_id=$1 RETURNING item_id", [ctx.pid]);
  for (const r of back) await addItem(ctx, r.item_id, 1, "craft-preset");
  let missing = 0;
  for (const [slot, itemId] of (Array.isArray(p.boxes) ? p.boxes : []).entries()) {
    if (!itemId || !craftById(itemId)) continue;
    if (slot >= open || slot >= CRAFT_BOXES) { missing++; continue; }
    try {
      await takeItem(ctx, itemId, 1, "craft-preset");
    } catch (e) {
      if (e instanceof GameError) { missing++; continue; }
      throw e;
    }
    await ctx.q.query("INSERT INTO player_craft_box (player_id, slot, item_id) VALUES ($1,$2,$3)", [ctx.pid, slot, itemId]);
  }
  await syncTalentExtras(ctx.q, ctx.pid);
  return { id, name: p.name, missing };
}

/*
 * «Заначка» (the user 2026-11-29): one timed boost for the whole stash, switched on in a fight («Усиление»): every level-3
 * thing lying in the stash adds CRAFT_BOOST.damage to its weapon (12 «Медвежий рынок» — +3 600 to the Пушка) for
 * CRAFT_BOOST.hours, then it reloads CRAFT_BOOST.reloadHours (from the end). What it adds goes by the stash as it is now.
 * Counter "craftBoost:stash" = when it ends (ms).
 */
const HOUR = 3_600_000;
const STASH_KEY = "craftBoost:stash";
export interface StashBoostView { dmg: Record<string, number>; until: number; readyAt: number; on: boolean; hours: number }
export async function stashBoostView(q: Queryable, pid: number, now: number): Promise<StashBoostView> {
  const dmg: Record<string, number> = {};
  for (const id of await craftBoxes(q, pid)) {
    const b = id ? CRAFT_ITEMS_3.find((d) => d.id === id)?.boost : undefined;
    if (b) dmg[b.weapon] = (dmg[b.weapon] ?? 0) + b.damage;
  }
  const until = (await countersOf(q, pid))[STASH_KEY] ?? 0;
  return { dmg, until, readyAt: until ? until + CRAFT_BOOST.reloadHours * HOUR : 0, on: now < until, hours: CRAFT_BOOST.hours };
}
/** the flat damage «Заначка» adds to a weapon now */
export async function craftBoostFlat(q: Queryable, pid: number, weaponId: string, now: number): Promise<number> {
  const v = await stashBoostView(q, pid, now);
  return v.on ? v.dmg[weaponId] ?? 0 : 0;
}
export async function stashBoostOn(ctx: Ctx) {
  const v = await stashBoostView(ctx.q, ctx.pid, ctx.now);
  if (!Object.keys(v.dmg).length) throw new GameError("not_in_stash", "Положи в занык вещь 3 уровня");
  if (v.on) throw new GameError("boost_on", "Заначка уже работает");
  if (ctx.now < v.readyAt) throw new GameError("boost_reload", "Заначка ещё перезаряжается");
  await setTo(ctx.q, ctx.pid, STASH_KEY, ctx.now + CRAFT_BOOST.hours * HOUR);
  return { stashBoost: await stashBoostView(ctx.q, ctx.pid, ctx.now) };
}

/*
 * «Кислота» (вещь 4 ур., the user 2026-11-30): made once (on hand or in the stash), it is switched on in a fight («Усиление»): the next ONE
 * hit (any weapon, a pack of any size at once is one hit) deals ×CRAFT_ACID.mult; switching it on starts the reload
 * (CRAFT_ACID.reloadHours); not used within CRAFT_ACID.armedMin it is gone (the user 2026-11-30). Counters:
 * "craftAcid:armed" (ms — it waits for the hit till then), "craftAcid:ready" (ms, usable again).
 */
const ACID_ARMED = "craftAcid:armed";
const ACID_READY = "craftAcid:ready";
export interface AcidView { have: boolean; armed: boolean; armedUntil: number; readyAt: number; mult: number; hours: number }
export async function acidView(q: Queryable, pid: number, now = Date.now()): Promise<AcidView> {
  // made once is enough: on hand or in the stash (the user 2026-11-30: «не обязательно класть в ячейку»)
  const have = (await q.query("SELECT 1 FROM inventory WHERE player_id=$1 AND item_id='craft4-acid' AND qty > 0", [pid])).length > 0
    || (await craftBoxes(q, pid)).some((id) => id ? !!craftById(id)?.acid : false);
  const c = await countersOf(q, pid);
  const until = c[ACID_ARMED] ?? 0;
  return { have, armed: until > now, armedUntil: until > now ? until : 0, readyAt: c[ACID_READY] ?? 0, mult: CRAFT_ACID.mult, hours: CRAFT_ACID.reloadHours };
}
export async function acidOn(ctx: Ctx) {
  const v = await acidView(ctx.q, ctx.pid, ctx.now);
  if (!v.have) throw new GameError("no_acid", "Сначала собери «Кислоту» в крафте");
  if (v.armed) throw new GameError("acid_armed", "Кислота уже ждёт удара");
  if (ctx.now < v.readyAt) throw new GameError("acid_reload", "Кислота ещё перезаряжается");
  await setTo(ctx.q, ctx.pid, ACID_ARMED, ctx.now + CRAFT_ACID.armedMin * 60_000);
  await setTo(ctx.q, ctx.pid, ACID_READY, ctx.now + CRAFT_ACID.reloadHours * HOUR);
  return { acid: await acidView(ctx.q, ctx.pid, ctx.now) };
}
/** the hit takes the armed acid (still within its hour): its multiplier (1 — none) */
export async function acidTake(q: Queryable, pid: number, now: number): Promise<number> {
  const r = await q.query("UPDATE player_counters SET n = 0 WHERE player_id=$1 AND key=$2 AND n > $3 RETURNING n", [pid, ACID_ARMED, now]);
  return r.length ? CRAFT_ACID.mult : 1;
}
