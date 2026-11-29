import { RETIRED_FINDS } from "./items.ts";
/*
 * Мини-игры во дворе: блэкджек (общий стол до 6 игроков, ставки), зонк (кости), покер и апгрейдер находок.
 * Зонк — 4 уровня сложности (ZONK_LEVELS): 1-й за рубли (первые 3 игры дня бесплатно), 2–4-й за доллары.
 * Апгрейдер: находку из двора (или несколько одинаковых) пробуем превратить в вещь дороже; шанс = стоимость ставки /
 * стоимость цели × 0,9, не больше 75%. Проигрыш — ставка сгорает.
 * Здесь только правила и числа; сервер (server/systems/games.ts) раздаёт карты и кидает кости.
 */
import { OFFERS } from "./shop.ts";
import type { Currency } from "./currencies.ts";
import type { Reward } from "./rewards.ts";

export type GameKind = "zonk";
export interface GameRules { freePerDay: number; price: { currency: Currency; amount: number }; title: string }
export const GAME_RULES: Record<GameKind, GameRules> = {
  zonk: { freePerDay: 3, price: { currency: "RUB", amount: 150 }, title: "Зонк" },
};

/* ---------------- blackjack ---------------- */
/** a card: rank 1 (ace) … 13 (king), suit 0…3 */
export interface Card { r: number; s: number }
export const SUITS = ["♠", "♥", "♦", "♣"] as const;
export const RANKS = ["", "A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

/** the best total of a hand: aces count 11 while that does not bust */
export function handValue(cards: Card[]): number {
  let sum = 0, aces = 0;
  for (const c of cards) {
    if (c.r === 1) { aces++; sum += 11; } else sum += Math.min(10, c.r);
  }
  while (sum > 21 && aces > 0) { sum -= 10; aces--; }
  return sum;
}
export const isBlackjack = (cards: Card[]) => cards.length === 2 && handValue(cards) === 21;

export type BjOutcome = "blackjack" | "win" | "push" | "lose";
export const BJ_TITLES: Record<BjOutcome, string> = { blackjack: "Блэкджек!", win: "Победа!", push: "Ничья", lose: "Проигрыш" };

/** the result of a hand against the dealer once both are done (natural = the first two cards, not after a split) */
export function bjOutcome(player: Card[], dealer: Card[], split = false): BjOutcome {
  const p = handValue(player), d = handValue(dealer);
  if (p > 21) return "lose";
  const pBj = !split && isBlackjack(player);
  if (pBj && !isBlackjack(dealer)) return "blackjack";
  if (isBlackjack(dealer) && !pBj) return "lose";
  if (d > 21 || p > d) return "win";
  return p === d ? "push" : "lose";
}

/*
 * Стол блэкджека во дворе: BJ_SEATS мест, хозяин стола зовёт игроков из своего клана на пустые места, все играют против
 * дилера. Ставка BJ_BET.min…BJ_BET.max USD; сайды по желанию: «Идеальные пары» (две первые карты) и «21+3» (две
 * первые карты + открытая карта дилера), каждый 0…BJ_SIDE_MAX USD. Выплаты как в казино: победа 1:1, блэкджек 3:2,
 * ничья — ставка назад. Дилер добирает до 17 и стоит на мягких 17. Сплит — две карты одного достоинства (до 4 рук,
 * тузы получают по одной карте), удвоение — на двух картах. Бесплатная ставка (BJ_FREE в день) — 1 USD за счёт
 * заведения: выигрыш платится, проигрыш ничего не стоит; её нельзя удвоить или разбить.
 */
export const BJ_SEATS = 6;
export const BJ_BET = { min: 1, max: 25 };
export const BJ_SIDE_MAX = 10;
export const BJ_FREE = { perDay: 3, bet: 1 };
export const BJ_MAX_HANDS = 4;
/** time for a move; time to bet (after the table is cleared, or once the first bet is on an idle table) */
export const BJ_TURN_MS = 30_000;
export const BJ_BET_MS = 20_000;
/** how long the results of a round stay on the table before the cards and stakes are cleared away */
export const BJ_SHOW_MS = 5_000;
/**
 * Insurance: when the dealer shows an ace, everyone with a paid stake may insure it for half the stake before the
 * moves (BJ_INS_MS to answer). The dealer then peeks: a blackjack pays the insurance 2:1 (and the round ends), else
 * the insurance is lost and the round goes on. A free stake cannot be insured.
 */
export const BJ_INS_MS = 10_000;
export const BJ_INS_PAY = 2;
export const bjInsurance = (bet: number) => Math.ceil(bet / 2); // whole dollars only
/** what one stake returns for each outcome (the stake included) */
export const BJ_RETURN: Record<BjOutcome, number> = { blackjack: 2.5, win: 2, push: 1, lose: 0 };

export const cardValue = (c: Card) => Math.min(10, c.r);
export const canSplitCards = (cards: Card[]) => cards.length === 2 && cardValue(cards[0]) === cardValue(cards[1]);

/** «Идеальные пары»: a pair in the first two cards — mixed colours 6:1, same colour 12:1, same suit 25:1 */
export type PairHit = "perfect" | "colored" | "mixed";
export const PP_PAY: Record<PairHit, number> = { mixed: 6, colored: 12, perfect: 25 };
export const PP_TITLES: Record<PairHit, string> = { mixed: "Разноцветная пара", colored: "Цветная пара", perfect: "Идеальная пара" };
const red = (c: Card) => c.s === 1 || c.s === 2;
export function perfectPairs(a: Card, b: Card): PairHit | null {
  if (a.r !== b.r) return null;
  if (a.s === b.s) return "perfect";
  return red(a) === red(b) ? "colored" : "mixed";
}

/** «21+3»: the two cards and the dealer's open card as a three-card poker hand */
export type T3Hit = "suited" | "sflush" | "trips" | "straight" | "flush";
export const T3_PAY: Record<T3Hit, number> = { flush: 5, straight: 10, trips: 30, sflush: 40, suited: 100 };
export const T3_TITLES: Record<T3Hit, string> = { flush: "Флеш", straight: "Стрит", trips: "Тройка", sflush: "Стрит-флеш", suited: "Тройка одной масти" };
export function twentyOnePlus3(a: Card, b: Card, up: Card): T3Hit | null {
  const cs3 = [a, b, up];
  const flush = cs3.every((c) => c.s === a.s);
  const trips = cs3.every((c) => c.r === a.r);
  if (trips) return flush ? "suited" : "trips";
  const rs = cs3.map((c) => c.r).sort((x, y) => x - y);
  const straight = (rs[1] === rs[0] + 1 && rs[2] === rs[1] + 1) || rs.join(",") === "1,12,13";
  if (straight && flush) return "sflush";
  if (straight) return "straight";
  return flush ? "flush" : null;
}

/* ---------------- zonk (кости, «Farkle») ---------------- */
/*
 * 6 костей. Очки: 1 = 100, 5 = 50; три одинаковых = номинал × 100 (три единицы = 1000); четыре — вдвое больше трёх,
 * пять — вчетверо, шесть — в 8 раз; стрит 1-2-3-4-5-6 = 1500; три пары = 750.
 * Партия — ZONK_ROUNDS попыток. В попытке бросаешь, откладываешь очковые кости и решаешь: бросить оставшиеся или
 * записать очки попытки в общий счёт. Бросок без очков — «Зонк»: очки этой попытки сгорают, попытка потрачена.
 * Отложены все 6 — бросаешь все шесть заново. После последней попытки общий счёт даёт награду (zonkPrize).
 */
export const ZONK_DICE = 6;
export const ZONK_ROUNDS = 10;

/** points of a set of dice where every die must count; null if some die does not score */
export function zonkScore(dice: number[]): number | null {
  if (!dice.length) return null;
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) n[d]++;
  if (dice.length === 6 && n.slice(1).every((x) => x === 1)) return 1500;
  if (dice.length === 6 && n.filter((x) => x === 2).length === 3) return 750;
  let pts = 0;
  for (let f = 1; f <= 6; f++) {
    let c = n[f];
    if (c >= 3) {
      pts += (f === 1 ? 1000 : f * 100) * 2 ** (c - 3);
      c = 0;
    }
    if (f === 1) pts += c * 100;
    else if (f === 5) pts += c * 50;
    else if (c > 0) return null;
  }
  return pts;
}

/**
 * Kept dice split into the combinations that score them (how the board signs them under the dice): a straight or three
 * pairs is one group of six; three or more of a face is one group; every lone 1 or 5 is its own group. A die that does
 * not score is its own group with points null. The groups add up to zonkScore when every die scores.
 */
export function zonkGroups(dice: number[]): { dice: number[]; points: number | null }[] {
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) n[d]++;
  if (dice.length === 6 && n.slice(1).every((x) => x === 1)) return [{ dice: [1, 2, 3, 4, 5, 6], points: 1500 }];
  if (dice.length === 6 && n.filter((x) => x === 2).length === 3) return [{ dice: [...dice].sort((a, b) => a - b), points: 750 }];
  const out: { dice: number[]; points: number | null }[] = [];
  for (const f of [1, 5, 2, 3, 4, 6]) {
    const c = n[f];
    if (!c) continue;
    if (c >= 3) out.push({ dice: Array(c).fill(f), points: (f === 1 ? 1000 : f * 100) * 2 ** (c - 3) });
    else for (let k = 0; k < c; k++) out.push({ dice: [f], points: f === 1 ? 100 : f === 5 ? 50 : null });
  }
  // the dice that score nothing go last
  return [...out.filter((x) => x.points !== null), ...out.filter((x) => x.points === null)];
}

/** the combinations kept dice make (the achievements «Зонк: комбинации»): x3…x6 of a face, three ones, three pairs, the straight */
export function zonkCombos(dice: number[]): string[] {
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) n[d]++;
  if (dice.length === 6 && n.slice(1).every((x) => x === 1)) return ["straight"];
  if (dice.length === 6 && n.filter((x) => x === 2).length === 3) return ["pairs3"];
  const out: string[] = [];
  for (let f = 1; f <= 6; f++) {
    if (n[f] >= 3) out.push(`x${n[f]}`);
    if (f === 1 && n[f] >= 3) out.push("ones3");
  }
  return out;
}

/** does a roll have anything that scores? */
export function zonkHasScore(dice: number[]): boolean {
  const n = [0, 0, 0, 0, 0, 0, 0];
  for (const d of dice) n[d]++;
  if (n[1] || n[5]) return true;
  if (n.some((x) => x >= 3)) return true;
  if (dice.length === 6 && n.filter((x) => x === 2).length === 3) return true;
  return false;
}

/** an attempt can be written down only from this many points (less — keep rolling or risk a zonk) */
export const ZONK_BANK_MIN = 300;

/*
 * Уровни сложности зонка: за ZONK_ROUNDS попыток набери target очков. Набрал — партия сразу кончается победой: награда
 * win и winXp опыта зонка. Не набрал за все попытки или сдался — только 1 опыт (fail пустой).
 * Вход за рубли (первая игра дня 1-го уровня бесплатно), победа — спички, со 2-го уровня и рубли.
 * Цены посчитаны так, чтобы фармить было невыгодно: при хорошей игре 4000 набирают ~3 партии из 4, 5500 — ~1 из 3,
 * 7000 — ~1 из 8, 10000 — ~1 из 70 (проверено симуляцией, tools/zonk-sim.mjs) — на круг выигрыш чуть меньше входа,
 * в плюс выходит тот, кому везёт и кто вовремя рискует.
 */
export type ZonkLevel = 1 | 2 | 3 | 4 | 5;
/** «Спички»: the zonk's own prize — spent on the zonk's bags (ZONK_BAGS) */
export const ZONK_MATCHES = "matches";
/** the zonk's bags (the user 2026-11-29): matches for a TATTOO_CHANCE of a piece of the bag's set not got yet; the set
 *  all got — ZONK_BAG_DONE papirosы and teeth each opening */
export const ZONK_BAGS = [
  { id: "kosti", name: "Мешочек «Кости»", set: "zk-kosti", price: 1000, img: "/assets/zonk/bag-1.webp" },
  { id: "chifir", name: "Мешочек «Чифир»", set: "zk-chifir", price: 1500, img: "/assets/zonk/bag-2.webp" },
] as const;
export const ZONK_BAG_TATTOO_CHANCE = 0.3;
/** every opening besides (the user 2026-11-29): authority, papirosы and нычки in these ranges */
export const ZONK_BAG_LOOT = { xp: [120, 212], PAP: [1120, 1324], stash: [5, 10] } as const;
export const ZONK_BAG_DONE = { PAP: 500, TOOTH: 500 } as const;
export interface ZonkLevelDef { level: ZonkLevel; target: number; entry: { currency: Currency; amount: number }; win: Reward; winXp: number; fail: Reward }
export const ZONK_LEVELS: ZonkLevelDef[] = [
  // the user's table: the entry in roubles, the win in спички (+ roubles from level 2), no consolation money
  { level: 1, target: 4000, entry: { currency: "RUB", amount: 10 }, win: { items: [{ id: ZONK_MATCHES, qty: 150 }] }, winXp: 10, fail: {} },
  { level: 2, target: 5500, entry: { currency: "RUB", amount: 30 }, win: { currencies: { RUB: 45 }, items: [{ id: ZONK_MATCHES, qty: 300 }] }, winXp: 15, fail: {} },
  { level: 3, target: 7000, entry: { currency: "RUB", amount: 50 }, win: { currencies: { RUB: 100 }, items: [{ id: ZONK_MATCHES, qty: 500 }] }, winXp: 25, fail: {} },
  { level: 4, target: 8500, entry: { currency: "RUB", amount: 100 }, win: { currencies: { RUB: 300 }, items: [{ id: ZONK_MATCHES, qty: 1000 }] }, winXp: 50, fail: {} },
  { level: 5, target: 10000, entry: { currency: "RUB", amount: 500 }, win: { currencies: { RUB: 8000 }, items: [{ id: ZONK_MATCHES, qty: 5000 }] }, winXp: 100, fail: {} },
];
export const zonkLevelDef = (level: number) => ZONK_LEVELS.find((l) => l.level === level);
export const ZONK_FAIL_XP = 1;
/** zonk experience: every ZONK_XP_PER_LEVEL xp is a level */
export const ZONK_XP_PER_LEVEL = 100;
export function zonkXpLevel(xp: number): { level: number; from: number; to: number } {
  const level = Math.floor(Math.max(0, xp) / ZONK_XP_PER_LEVEL);
  return { level, from: level * ZONK_XP_PER_LEVEL, to: (level + 1) * ZONK_XP_PER_LEVEL };
}

/* ---------------- upgrader ---------------- */
/*
 * Ставка — вещь (обычная из инвентаря, несколько одинаковых, или уже улучшенная). Выбираешь множитель: ×2, ×4, ×8,
 * или шанс: 15%, 30%, 70%. Шанс = 90% / множитель. Получилось — в инвентарь падает УЛУЧШЕННАЯ вещь (с обводкой)
 * стоимостью «ставка × множитель»: это самая дорогая вещь, чья обычная цена не выше этой суммы. Улучшенная вещь
 * продаётся за свою стоимость; в остальном это та же вещь: кофе даёт ту же энергию, оружие бьёт так же
 * (чтобы ударить им, её берут в бой — она становится обычной). Её можно поставить в апгрейдер снова.
 */
/**
 * what things are worth in the upgrader (rubles): a thing sold in the shop is worth exactly its shop price (never more —
 * a thing bought cheap and staked dear was a farm), the yard finds their sell price
 */
export const ITEM_VALUES: Record<string, number> = {
  // the retired yard finds still count as a stake (old stock), but no win gives them (upgradeTarget)
  "bottle-cap": 15, "flyer-passive": 25, "sticker-hodl": 40, spinner: 60, "lost-wallet": 150,
  ...Object.fromEntries(OFFERS.filter((o) => o.give.item && o.price.currency === "RUB" && ["weapons", "misc"].includes(o.section)).map((o) => [o.give.item!, o.price.amount])),
};
export const UPGRADE_EDGE = 0.9;
/** a spin of the upgrader: the first ones of a Moscow day are free, then each costs `price` */
export const UPGRADE_RULES = { freePerDay: 3, price: { currency: "RUB" as const, amount: 500 } };
/** the six buttons: three multipliers and three chances */
export const UPGRADE_MODES = [
  { id: "x2", label: "×2", mult: 2 },
  { id: "x4", label: "×4", mult: 4 },
  { id: "x8", label: "×8", mult: 8 },
  { id: "c15", label: "15%", mult: UPGRADE_EDGE / 0.15 },
  { id: "c30", label: "30%", mult: UPGRADE_EDGE / 0.3 },
  { id: "c70", label: "70%", mult: UPGRADE_EDGE / 0.7 },
] as const;
export type UpgradeMode = (typeof UPGRADE_MODES)[number]["id"];
export const upgradeMode = (id: string) => UPGRADE_MODES.find((m) => m.id === id);
export const upgradeChanceOf = (mult: number) => Math.round((UPGRADE_EDGE / mult) * 10000) / 10000;

/** the thing a win gives for this value: the most expensive item whose plain price fits (at least the cheapest) */
export function upgradeTarget(value: number): string {
  const live = Object.entries(ITEM_VALUES).filter(([id]) => !RETIRED_FINDS.has(id));
  const fits = live.filter(([, v]) => v <= value).sort((a, b) => b[1] - a[1]);
  return fits[0]?.[0] ?? live.sort((a, b) => a[1] - b[1])[0][0];
}
/** stake value × multiplier, rounded */
export const upgradeValue = (stake: number, mult: number) => Math.max(1, Math.round(stake * mult));

/* ---------------- poker (пять карт сразу) ---------------- */
/*
 * Платная игра: POKER_RULES.price за раздачу, до POKER_RULES.perDay раздач в сутки (МСК); «Фишка» (POKER_CHIP: кейс, чашки колеса, задания, зонк…) — одна раздача без оплаты. Сразу сдаётся 5 карт
 * из полной колоды, комбинация даёт награду из POKER_HANDS. Каждая раздача даёт опыт покера (xp комбинации); уровень
 * покера на награду не влияет (с v2: награды ровно как в таблице).
 * Шулерство: с 10 уровня покера после раздачи можно заменить карту на столе (нажать на неё — придёт новая из колоды),
 * с 15 — две замены, с 30 — три, с 50 — четыре, с 75 — пять, со 100 — шесть (POKER_CHEATS). Уровней покера — до 1000. Комбинация считается после замен.
 */
export const POKER_RULES = { perDay: 25, price: { currency: "GOLD" as const, amount: 5 } };
/** free hands a Moscow day (the user 2026-11-28): played first, before the paid ones, not counted in the day's limit */
export const POKER_FREE = 3;
/** the day's limit can be bought again (another perDay hands): this price, at most `perDay` times a Moscow day */
export const POKER_RESET = { price: { currency: "GOLD" as const, amount: 1500 }, perDay: 3 };
/** the yard item that pays for one poker hand */
export const POKER_CHIP = "poker-chip";
export type PokerHand = "royal" | "sflush" | "quads" | "full" | "flush" | "straight" | "trips" | "twopair" | "pair" | "high";
export interface PokerHandDef { id: PokerHand; name: string; xp: number; pay: Reward; sample: Card[]; /** a prize not in the game yet: promised, given when it comes */ promise?: string;
  /** a one-of-a-kind prize (the keys, «Ворон») already owned or promised: this instead */ repeat?: Reward }
const cs = (s: string): Card[] => s.split(" ").map((t) => ({ r: RANKS.indexOf(t.slice(0, -1) as (typeof RANKS)[number]), s: "shdc".indexOf(t.slice(-1)) }));
/** from the best down; the sample is what the row in the table shows */
export const POKER_HANDS: PokerHandDef[] = [
  // «Ворон» (the hero's shoulder, slot «Особое»): one of a kind — had already, gold bars instead
  { id: "royal", name: "Роял-флеш", xp: 100, pay: { items: [{ id: "raven", qty: 1 }] }, repeat: { currencies: { GOLD: 1500 } }, sample: cs("10s Js Qs Ks As") },
  { id: "sflush", name: "Стрит-флеш", xp: 60, pay: { items: [{ id: "keys-bundle", qty: 1 }] }, repeat: { currencies: { GOLD: 1000 } }, sample: cs("5h 6h 7h 8h 9h") },
  { id: "quads", name: "Каре", xp: 30, pay: { currencies: { GOLD: 600 } }, sample: cs("9s 9h 9d 9c Ks") },
  { id: "full", name: "Фулл-хаус", xp: 16, pay: { items: [{ id: "rug-pull-gun", qty: 40 }] }, sample: cs("Qh Qs Qd 7c 7h") },
  { id: "flush", name: "Флеш", xp: 12, pay: { currencies: { GOLD: 40 } }, sample: cs("2d 6d 9d Jd Kd") },
  { id: "straight", name: "Стрит", xp: 10, pay: { items: [{ id: "gpu", qty: 15 }] }, sample: cs("4c 5h 6s 7d 8c") },
  { id: "trips", name: "Тройка", xp: 6, pay: { items: [{ id: "poker-sticker", qty: 500 }] }, sample: cs("8s 8h 8d 3c Js") },
  { id: "twopair", name: "Две пары", xp: 4, pay: { items: [{ id: "gpu", qty: 5 }] }, sample: cs("Js Jh 4d 4c Ah") },
  { id: "pair", name: "Пара", xp: 2, pay: { currencies: { RUB: 20 } }, sample: cs("10h 10c 3s 7d Kc") },
  { id: "high", name: "Ничего", xp: 1, pay: { items: [{ id: "poker-sticker", qty: 100 }] }, sample: cs("2s 6h 9d Jc Kh") },
];
export const pokerHandDef = (id: PokerHand) => POKER_HANDS.find((h) => h.id === id)!;

/** the best combination of five cards and which of them make it (a lone high card: just that card) */
export function pokerHand(cards: Card[]): { hand: PokerHand; used: number[] } {
  const hi = (r: number) => (r === 1 ? 14 : r);
  const all = cards.map((_, i) => i);
  const byRank = new Map<number, number[]>();
  cards.forEach((c, i) => byRank.set(c.r, [...(byRank.get(c.r) ?? []), i]));
  const groups = [...byRank.values()].sort((a, b) => b.length - a.length);
  const flush = cards.length === 5 && cards.every((c) => c.s === cards[0].s);
  const ranks = [...new Set(cards.map((c) => hi(c.r)))].sort((a, b) => a - b);
  const wheel = ranks.join(",") === "2,3,4,5,14";
  const straight = cards.length === 5 && ranks.length === 5 && (ranks[4] - ranks[0] === 4 || wheel);
  if (straight && flush) return { hand: ranks[0] === 10 ? "royal" : "sflush", used: all };
  if (groups[0].length === 4) return { hand: "quads", used: groups[0] };
  if (groups[0].length === 3 && groups[1]?.length === 2) return { hand: "full", used: all };
  if (flush) return { hand: "flush", used: all };
  if (straight) return { hand: "straight", used: all };
  if (groups[0].length === 3) return { hand: "trips", used: groups[0] };
  if (groups[0].length === 2 && groups[1]?.length === 2) return { hand: "twopair", used: [...groups[0], ...groups[1]].sort((a, b) => a - b) };
  if (groups[0].length === 2) return { hand: "pair", used: groups[0] };
  const top = cards.reduce((b, c, i) => (hi(c.r) > hi(cards[b].r) ? i : b), 0);
  return { hand: "high", used: [top] };
}

/* poker experience: level L needs POKER_XP_STEP × L + L × (L − 1) / 2 xp in total (level 20 ≈ 390, 50 ≈ 1725, 100 ≈ 5950, 1000 ≈ 509 500) */
export const POKER_XP_STEP = 10;
export const POKER_MAX_LEVEL = 1000;
/** the money bonus grows with the level up to this one */
export const POKER_BONUS_LEVELS = 20;
export const POKER_LEVEL_BONUS = 0.015;
export const pokerXpFor = (level: number) => POKER_XP_STEP * level + (level * (level - 1)) / 2;
/** card swaps after the deal, by poker level (the best that fits) */
export const POKER_CHEATS = [{ level: 100, swaps: 6 }, { level: 75, swaps: 5 }, { level: 50, swaps: 4 }, { level: 30, swaps: 3 }, { level: 15, swaps: 2 }, { level: 10, swaps: 1 }] as const;
export const pokerCheats = (level: number) => POKER_CHEATS.find((c) => level >= c.level)?.swaps ?? 0;
export function pokerLevel(xp: number): { level: number; from: number; to: number | null } {
  let level = 0;
  while (level < POKER_MAX_LEVEL && xp >= pokerXpFor(level + 1)) level++;
  return { level, from: pokerXpFor(level), to: level >= POKER_MAX_LEVEL ? null : pokerXpFor(level + 1) };
}
/** a combination's prize (the same at every poker level) */
export function pokerPay(hand: PokerHand, _level: number): Reward {
  // the prizes are exactly as set (the user's table): the poker level no longer adds to the money
  return pokerHandDef(hand).pay;
}

/* the poker's cases: bought for stickers (the poker's own prize), each with its tattoo set */
export const POKER_STICKER = "poker-sticker";
export const POKER_CASES = [
  { n: 1, name: "Бронзовый кейс", price: 500, set: "pk-mast" },
  { n: 2, name: "Серебряный кейс", price: 1000, set: "pk-bluff" },
  { n: 3, name: "Золотой кейс", price: 1500, set: "pk-royal" },
] as const;
/** in every case: authority, roubles, dollars; a piece of its set with this chance (a missing one), a нычка now and then */
export const POKER_CASE_TATTOO = 0.3;
export const POKER_CASE_STASH = 0.25;
export const POKER_CASE_XP = [2000, 4000] as const;
export const POKER_CASE_RUB = [700, 1400] as const;
export const POKER_CASE_GOLD = [3, 7] as const;

/* ---------------- around the mini-games ---------------- */
/** the best zonk game of a Moscow day: its player gets this the next day (a prize window, prizes table) */
export const ZONK_DAY_PRIZE: Reward = { currencies: { RUB: 5 }, items: [{ id: "poker-chip", qty: 3 }] };
/** the weekly mini-game ratings: places 1–3 of each game get these */
export const GAME_WEEK_PRIZES: Reward[] = [
  { currencies: { RUB: 15 }, items: [{ id: "poker-chip", qty: 5 }] },
  { currencies: { RUB: 10 }, items: [{ id: "poker-chip", qty: 3 }] },
  { currencies: { RUB: 5 }, items: [{ id: "poker-chip", qty: 2 }] },
];
export type GameBoard = "poker" | "zonk" | "bj";
/**
 * what each weekly mini-game rating counts (col: the game_weekly column): poker — the best combination of the week
 * (pokerRank: royal 10 … high card 1), zonk — the best score of one game of the week, blackjack — the net winnings (USD)
 */
export const GAME_BOARDS: { id: GameBoard; name: string; unit: string; col: string }[] = [
  { id: "poker", name: "Покер", unit: "комбинация", col: "poker_best" },
  { id: "zonk", name: "Зонк", unit: "очков", col: "zonk_best" },
  { id: "bj", name: "Блэкджек", unit: "RUB", col: "bj" },
];
/** a poker hand as a number for the weekly rating: royal flush 10 … high card 1 */
export const pokerRank = (hand: PokerHand) => POKER_HANDS.length - POKER_HANDS.findIndex((h) => h.id === hand);
export const pokerHandOfRank = (rank: number) => POKER_HANDS[POKER_HANDS.length - rank] ?? null;
/** the cockroach in the zonk room: a tap squashes it for 50 papirosы (the user 2026-11-29; was 15 roubles) and now and then a «Фишка», not too often */
export const ROACH_RULES = { reward: { currencies: { PAP: 50 } } as Reward, chipChance: 0.05, cooldownMs: 10 * 60_000, perDay: 12 };

/*
 * Zonk duels 1 on 1: a player calls another one with a stake (USD); the stake is taken from both when the call is
 * accepted. Each plays his own DUEL_ROUNDS attempts (no target, the same rules). More points wins the pot minus
 * DUEL_FEE; a draw gives the stakes back. A call not accepted in DUEL_ANSWER_MS is cancelled (stake back); a duel not
 * played to the end by both in DUEL_PLAY_MS goes to the one who finished (nobody finished — stakes back).
 */
/**
 * Zonk: the target reached does not end the game — the prize is paid then and there and the player chooses:
 * «Закончить» or «Продолжить» (for the day record). Going on never adds to the prize, and every zonk after it takes
 * ZONK_CONT_PENALTY points off.
 */
export const ZONK_CONT_PENALTY = 1000;
export const DUEL_STAKES = [1, 5, 10, 25] as const;
export const DUEL_ROUNDS = 5;
export const DUEL_FEE = 0.05;
/** a call waits 5 minutes for the answer, then it goes away by itself (the stake back) and the player can be called again */
export const DUEL_ANSWER_MS = 5 * 60_000;
export const DUEL_PLAY_MS = 24 * 3600_000;
/** open calls a player may have at once */
export const DUEL_MAX_OPEN = 3;
