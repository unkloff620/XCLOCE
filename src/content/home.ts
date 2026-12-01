import type { Currency } from "./currencies.ts";
import { TATTOO_IDS, oneTattooPerZone } from "./tattoos.ts";

/*
 * Дом: оборудование на заднем плане и комнаты — только для вида, бонусов они не дают (кроме трофеев).
 * Бонусы складываются: подсветка (по уровню), каждый купленный стол / монитор / кресло + все купленные комнаты.
 * Черновые цены и бонусы — правятся здесь.
 */

export interface Bonus {
  /** шанс крита, доля (0.05 = 5%) */
  critChance?: number;
  /** не используется: сила крита — только от талантов оружия (×1.5 → ×2 на максимуме) */
  critDamage?: number;
  /** добавка к урону оружия, доля */
  damage?: number;
  /** +к лимиту энергии (только комнаты) */
  energyMax?: number;
  /** +урон кулака, единиц (только комнаты) */
  fistDamage?: number;
}

export const BASE_CRIT_MULT = 1.5;

export interface Price { currency: Currency; amount: number }

/** One thing for the room that is bought on its own (a desk, a monitor, a chair), in any order. */
export interface PieceDef {
  name: string;
  /** picture in public/assets/home */
  art: string;
  price: Price;
  /** bonus this piece gives while owned (pieces of one kind add up) */
  bonus: Bonus;
  /**
   * a boss's own piece (the chairs in the style of his room): one of his things (the user 2026-11-27) — it drops with his
   * clothes in the mode they drop in, by the same chance and pity (server/systems/combat.ts planUnlock); then it is
   * bought here like the rest
   */
  drop?: { boss: string };
}
/** the unlock (player_unlocks) a dropped piece leaves: bought in the room editor afterwards */
export const pieceUnlockId = (art: string) => `piece:${art}`;
/** a boss's own pieces (his chair): which equipment, its bit in the owned mask, the piece */
export const bossPieces = (bossId: string) =>
  EQUIPMENT.flatMap((e) => (e.pieces ?? []).map((pc, i) => ({ equipment: e.id, bit: i, pc })).filter((x) => x.pc.drop?.boss === bossId));

export interface EquipmentDef {
  id: string;
  name: string;
  description: string;
  /** sequential upgrades (RGB): price of each level and the total bonus on it */
  levels: { price: Price; bonus: Bonus }[];
  /** room things: what stands there for free … */
  base?: { name: string; art: string };
  /** … and the pieces bought one by one (piece k is bit k-1 of the owned mask) */
  pieces?: PieceDef[];
  /** monitors: every owned piece can stand at once (each has its own place); desk and chair: one at a time */
  multi?: boolean;
  /** multi: the free base thing stands in the place of this piece (the old CRT on the right) — one or the other */
  baseSpot?: number;
}

export const EQUIPMENT: EquipmentDef[] = [
  {
    id: "chair", name: "Кресло", description: "Спина прямая — рука твёрдая. Сидишь на любом купленном.",
    levels: [],
    base: { name: "Табуретка", art: "seat-1" },
    pieces: [
      { name: "Офисное кресло", art: "chair-1", price: { currency: "RUB", amount: 2500 }, bonus: {} },
      { name: "Геймерское кресло", art: "chair-2", price: { currency: "RUB", amount: 4_000 }, bonus: {} },
      { name: "Трон трейдера", art: "chair-3", price: { currency: "RUB", amount: 6_000 }, bonus: {} },
      // the bosses' chairs, each in the style of his room: one of the boss's things (PieceDef.drop)
      { name: "Ледяное кресло", art: "chair-datsik", price: { currency: "RUB", amount: 2000 }, bonus: {}, drop: { boss: "datsik" } },
      { name: "Неоновое кресло", art: "chair-kedr", price: { currency: "RUB", amount: 2500 }, bonus: {}, drop: { boss: "kedr" } },
      { name: "Капитанское кресло", art: "chair-mugo", price: { currency: "RUB", amount: 3000 }, bonus: {}, drop: { boss: "mugo" } },
      { name: "Кресло кассира", art: "chair-garkusha", price: { currency: "RUB", amount: 3500 }, bonus: {}, drop: { boss: "garkusha" } },
      { name: "Угол ринга", art: "chair-bebyakyan", price: { currency: "RUB", amount: 4000 }, bonus: {}, drop: { boss: "bebyakyan" } },
      { name: "Расписной трон", art: "chair-babafey", price: { currency: "RUB", amount: 5000 }, bonus: {}, drop: { boss: "babafey" } },
      { name: "Кресло лудомана", art: "chair-vodovoz", price: { currency: "RUB", amount: 6000 }, bonus: {}, drop: { boss: "vodovoz" } },
      { name: "Белый трон", art: "chair-knyaz", price: { currency: "RUB", amount: 6500 }, bonus: {}, drop: { boss: "knyaz" } },
      { name: "Кресло Пепе", art: "chair-pepe", price: { currency: "RUB", amount: 7000 }, bonus: {}, drop: { boss: "pepe" } },
      // new pieces go at the end: a piece is a bit of the owned mask by its place in this list
      { name: "Кресло Вадима", art: "chair-vadim", price: { currency: "RUB", amount: 7500 }, bonus: {}, drop: { boss: "vadim" } },
      { name: "Кресло Боцмана", art: "chair-botsman", price: { currency: "RUB", amount: 8000 }, bonus: {}, drop: { boss: "botsman" } },
      { name: "Бочка Утилизатора", art: "chair-utilizator", price: { currency: "RUB", amount: 8800 }, bonus: {}, drop: { boss: "utilizator" } },
    ],
  },
];


export interface RoomDef {
  id: string;
  name: string;
  description: string;
  price: Price | null;
  bonus: Bonus;
  /** a room that drops from a boss: it can be bought only after it dropped (chance per win that earned the pass) */
  drop?: { boss: string; chance: number };
}

/**
 * Every boss with his own fight room (content/bosses.ts BOSS_ARENAS) gives that room to the players' homes too: it drops
 * from his «Блатной» wins with ROOM_DROP_CHANCE (ROOM_PITY wins without luck — for sure) and is bought afterwards.
 */
export const ROOM_DROP_CHANCE = 0.5;

export const ROOM_DEFS: RoomDef[] = [
  { id: "basic", name: "Каморка", description: "С чего все начинали: облезлые обои, старый стол, ламповый монитор и табуретка.", price: null, bonus: {} },
  { id: "freezer", name: "Морозилка", description: "Всё во льду: замёрзший монитор, кресло в инее и сугробы по углам. Выпадает с Дацкоу.", price: { currency: "PAP", amount: 1500 }, bonus: {}, drop: { boss: "datsik", chance: ROOM_DROP_CHANCE } },
  { id: "neon", name: "Неоновая хата", description: "Обои с узором, кот на крыше и RGB-лента под потолком. Выпадает с Кедра.", price: { currency: "PAP", amount: 2000 }, bonus: {}, drop: { boss: "kedr", chance: ROOM_DROP_CHANCE } },
  { id: "shark", name: "Акулья берлога", description: "Аквариум во всю стену, иллюминатор, сети и якорь — логово Мугонатора. Выпадает с Мугонатора.", price: { currency: "PAP", amount: 3000 }, bonus: {}, drop: { boss: "mugo", chance: ROOM_DROP_CHANCE } },
  { id: "backroom", name: "Денежная подсобка", description: "Пачки купюр на полке, счётная машинка и тяжёлый сейф. Выпадает с Гаркуши.", price: { currency: "PAP", amount: 3500 }, bonus: {}, drop: { boss: "garkusha", chance: ROOM_DROP_CHANCE } },
  { id: "boxing", name: "Боксёрская", description: "Перчатки на стене, плакаты легенд и полка «для храбрости». Выпадает с Командате.", price: { currency: "PAP", amount: 4000 }, bonus: {}, drop: { boss: "bebyakyan", chance: ROOM_DROP_CHANCE } },
  { id: "izba", name: "Изба Бабафея", description: "Бревенчатые стены, балалайки, самовар и расписной сундук. Выпадает с Бабафея.", price: { currency: "PAP", amount: 5000 }, bonus: {}, drop: { boss: "babafey", chance: ROOM_DROP_CHANCE } },
  { id: "ludoman", name: "Берлога лудомана", description: "Однорукий бандит у стены, гора курьерских сумок и рассвет в окне. Выпадает с Востока.", price: { currency: "PAP", amount: 6000 }, bonus: {}, drop: { boss: "vodovoz", chance: ROOM_DROP_CHANCE } },
  { id: "pepe", name: "Гардеробная Пепе", description: "Синие свитера на вешалке, гантели, флаг с быком и светящаяся таблетка на полке. Выпадает с ивента «Пепе».", price: { currency: "PAP", amount: 7000 }, bonus: {}, drop: { boss: "pepe", chance: ROOM_DROP_CHANCE } },
  { id: "vault", name: "Хранилище Князя", description: "Светлые обои, круглая дверь сейфа, полка с леджерами, портреты классиков и листва за окном. Выпадает с Князя.", price: { currency: "PAP", amount: 6500 }, bonus: {}, drop: { boss: "knyaz", chance: ROOM_DROP_CHANCE } },
  { id: "cabinet", name: "Кабинет Вадима", description: "Тёмное дерево, ночной город за окном, полка с брелоками от тачек и спорткар в золотой раме. Выпадает с Вадима.", price: { currency: "PAP", amount: 7500 }, bonus: {}, drop: { boss: "vadim", chance: ROOM_DROP_CHANCE } },
  { id: "dojo", name: "Додзё Боцмана", description: "Тёмный зал с зелёными ширмами, по стене бежит код, у стены — боксёрская груша. Выпадает с Боцмана.", price: { currency: "PAP", amount: 8000 }, bonus: {}, drop: { boss: "botsman", chance: ROOM_DROP_CHANCE } },
  { id: "coder", name: "Берлога кодера", description: "Круглое окно с вентилятором, кот на кровати, кружки кофе и чипсы на полу; за окном день сменяет ночь. Выпадает с Фокуса.", price: { currency: "PAP", amount: 9500 }, bonus: {}, drop: { boss: "fokus", chance: ROOM_DROP_CHANCE } },
  { id: "forge", name: "Лавовая кузня", description: "Пещера Солнца: огненный шар крутится за солнечными воротами, лава кипит в трещинах пола, мигает прожектор. Выпадает с Солнца.", price: { currency: "PAP", amount: 12_000 }, bonus: {}, drop: { boss: "solntse", chance: ROOM_DROP_CHANCE } },
  { id: "workshop", name: "Мастерская Нитки", description: "Каморка портного: швейная машинка сама строчит, лампа качается и мигает, за окном качаются голые деревья. Выпадает с Нитки.", price: { currency: "PAP", amount: 9_000 }, bonus: {}, drop: { boss: "nitka", chance: ROOM_DROP_CHANCE } },
  { id: "lab", name: "Лаборатория Химика", description: "Подвал с решёткой на окне: яд кипит на горелке и по трубкам стекает в колбы, лампа на цепях качается и моргает, за окном плывут облака. Выпадает с Химика.", price: { currency: "PAP", amount: 10_000 }, bonus: {}, drop: { boss: "himik", chance: ROOM_DROP_CHANCE } },
  { id: "psycho", name: "Хата Психа", description: "Ковёр на стене, кожаный диван и груша на цепях; по телевизору — снег, магнитола долбит, а в окне мигалки: то красные, то синие. Выпадает с Психа.", price: { currency: "PAP", amount: 11_000 }, bonus: {}, drop: { boss: "psih", chance: ROOM_DROP_CHANCE } },
  // the rooms that drop from no boss: bought for dollars for now (where they drop from — later)
  { id: "office", name: "Офис трейдера", description: "Стеклянные стены, три графика и кофемашина.", price: { currency: "PAP", amount: 1_500 }, bonus: {} },
  { id: "acidyard", name: "Кислотный двор", description: "Ночной двор Утилизатора: ливень, гроза над воротами, мигающий фонарь и бочки с кислотой, что светится в лужах. Выпадает с Утилизатора.", price: { currency: "PAP", amount: 8_800 }, bonus: {}, drop: { boss: "utilizator", chance: ROOM_DROP_CHANCE } },
  { id: "penthouse", name: "Пентхаус To The Moon", description: "Вид на Луну, золото и бассейн из стейблкоинов.", price: { currency: "PAP", amount: 1_500 }, bonus: {} },
];

export const equipmentById = (id: string) => EQUIPMENT.find((e) => e.id === id);
/** the room things bought piece by piece */
export const PIECE_EQUIPMENT = EQUIPMENT.filter((e) => e.pieces?.length);
export const hasPiece = (mask: number, k: number) => k >= 1 && ((mask >> (k - 1)) & 1) === 1;
/** multi things: the bit that shows the free base (after the pieces' bits) */
export const baseBit = (e: EquipmentDef) => 1 << (e.pieces?.length ?? 0);
export const piecesCount = (mask: number) => { let n = 0; for (let m = mask; m; m >>= 1) n += m & 1; return n; };
/**
 * What stands in the room. Desk / chair: the chosen piece (0 = the free one) if owned, else the newest owned.
 * Monitors: a mask of the shown monitors (decor), only owned ones + the free CRT (baseBit); by default every owned monitor
 * stands, and the CRT stands while the right monitor is not bought.
 */
export function placedOf(id: string, pieces: Record<string, number>, decor: Record<string, number> = {}): number {
  const e = equipmentById(id);
  const owned = pieces[id] ?? 0;
  const pick = decor[id];
  if (e?.multi) {
    // the free base (old CRT) is one more bit after the pieces; it shares its place with piece `baseSpot`
    const base = baseBit(e);
    const spot = e.baseSpot ? 1 << (e.baseSpot - 1) : 0;
    let m = typeof pick === "number" && pick >= 0 ? pick & (owned | base) : owned | (owned & spot ? 0 : base);
    if (m & spot) m &= ~base;
    return m;
  }
  // -1: taken away (an empty corner; only the things that may go — REMOVABLE)
  if (pick === -1 && REMOVABLE.has(id)) return -1;
  if (typeof pick === "number" && (pick === 0 || hasPiece(owned, pick))) return pick;
  for (let k = e?.pieces?.length ?? 0; k >= 1; k--) if (hasPiece(owned, k)) return k;
  return 0;
}
/** the room things that can be taken away altogether (the desk goes with the monitors on it; the computer stands on its
 *  own — "pc": 0 standing, -1 taken away); the seat always stays — the hero sits on it */
export const REMOVABLE = new Set<string>();
/** the picture of what stands in the room (desk / chair); undefined — taken away */
export const placedArt = (id: string, pieces: Record<string, number>, decor: Record<string, number> = {}) => {
  const e = equipmentById(id);
  const k = placedOf(id, pieces, decor);
  if (k < 0) return undefined;
  return k > 0 ? e?.pieces?.[k - 1]?.art : e?.base?.art;
};
export const roomById = (id: string) => ROOM_DEFS.find((r) => r.id === id);
/** the unlock key of a room that drops from a boss (stored with the shop unlocks) */
export const roomUnlockId = (id: string) => `room:${id}`;
/** like the boss's clothes: this many wins in a row without the room and it drops for sure */
export const ROOM_PITY = 10;
/** extra energy limit the owned rooms give */
export const roomsEnergyBonus = (rooms: string[]) => rooms.reduce((n, id) => n + (roomById(id)?.bonus.energyMax ?? 0), 0);

export function addBonus(a: Bonus, b: Bonus): Bonus {
  return { critChance: (a.critChance ?? 0) + (b.critChance ?? 0), critDamage: (a.critDamage ?? 0) + (b.critDamage ?? 0), damage: (a.damage ?? 0) + (b.damage ?? 0), energyMax: (a.energyMax ?? 0) + (b.energyMax ?? 0), fistDamage: (a.fistDamage ?? 0) + (b.fistDamage ?? 0) };
}

/** Trophies: reward items that stand in the room by themselves and add a bonus while owned. */
export const TROPHIES: { id: string; bonus: Bonus }[] = [
];

/** Total bonus from equipment levels, owned rooms and trophies (weapon talents are added per weapon in combat). */
export function totalBonus(levels: Record<string, number>, rooms: string[], trophies: string[] = [], pieces: Record<string, number> = {}): Required<Bonus> {
  let b: Bonus = {};
  for (const e of EQUIPMENT) {
    if (e.pieces?.length) {
      e.pieces.forEach((pc, i) => { if (hasPiece(pieces[e.id] ?? 0, i + 1)) b = addBonus(b, pc.bonus); });
      continue;
    }
    const lv = levels[e.id] ?? 0;
    if (lv > 0) b = addBonus(b, e.levels[Math.min(lv, e.levels.length) - 1].bonus);
  }
  for (const id of rooms) b = addBonus(b, roomById(id)?.bonus ?? {});
  for (const t of TROPHIES) if (trophies.includes(t.id)) b = addBonus(b, t.bonus);
  return { critChance: Math.min(0.75, b.critChance ?? 0), critDamage: 0, damage: b.damage ?? 0, energyMax: b.energyMax ?? 0, fistDamage: b.fistDamage ?? 0 };
}

/* ---------------- внешность ---------------- */
export const HAIR_STYLES = [
  { id: "bald", name: "Лысый" },
  { id: "sidepart", name: "Зачёс" },
  { id: "slick", name: "Кок" },
  { id: "shaggy", name: "Лохматый" },
  { id: "spiky", name: "Ёжик" },
] as const;
/** hair and skin colours are baked into the art by tools/rig/build-look.py — keep the lists in sync */
export const HAIR_COLORS = ["#4a2c1a", "#1d1a24", "#c9822f", "#f0d27a", "#b8401f", "#8d6bff", "#3fd2ff", "#e8e8f0"] as const;
/** iris colours, baked into pupils-<i>.webp by tools/rig/build-eyes.py (0 is the original dark iris) — keep in sync */
export const EYE_COLORS = ["#2a2a33", "#7a4a26", "#2f6fd6", "#2e9e5b", "#8a98a8", "#9b5de5", "#e0a32f", "#d63a3a"] as const;
export const SKIN_TONES = [
  { base: "#f8d5b4", shade: "#e2ad85" },
  { base: "#fcb477", shade: "#d28b5b" },
  { base: "#dda57a", shade: "#b97c52" },
  { base: "#b97a4e", shade: "#94592f" },
  { base: "#8a5534", shade: "#683c20" },
  { base: "#5e3a24", shade: "#432717" },
] as const;

export interface Look { hair: string; hairColor: number; eyes: number; skin: number; /** inked tattoos (content/tattoos.ts) */ tattoos?: string[]; /** the beard level 0–3 (a level a day unshaven; server-made) */ beard?: number }
/** the beard: a level a day since the last shave, at most BEARD_MAX */
export const BEARD_MAX = 3;
export const DAY_MS = 86_400_000;
export const unshavenDays = (shavedAt: number, now: number) => Math.max(0, Math.floor((now - shavedAt) / DAY_MS));
export const beardLevel = (shavedAt: number, now: number) => Math.min(BEARD_MAX, unshavenDays(shavedAt, now));
export const DEFAULT_LOOK: Look = { hair: "bald", hairColor: 0, eyes: 0, skin: 1, tattoos: [] };

export function normalizeLook(v: unknown): Look {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const idx = (x: unknown, n: number, d: number) => (typeof x === "number" && Number.isInteger(x) && x >= 0 && x < n ? x : d);
  return {
    hair: typeof o.hair === "string" && HAIR_STYLES.some((h) => h.id === o.hair) ? o.hair : DEFAULT_LOOK.hair,
    hairColor: idx(o.hairColor, HAIR_COLORS.length, DEFAULT_LOOK.hairColor),
    eyes: idx(o.eyes, EYE_COLORS.length, DEFAULT_LOOK.eyes),
    // one skin for everyone (the user 2026-11-29): the tone choice is gone, the hair and the eyes stay
    skin: DEFAULT_LOOK.skin,
    tattoos: Array.isArray(o.tattoos) ? oneTattooPerZone([...new Set(o.tattoos.filter((t): t is string => typeof t === "string" && TATTOO_IDS.includes(t)))]) : [],
  };
}

/* ---------------- подсказки [?] ---------------- */
export const HELP_TOPICS = ["bosses", "boss", "yard", "slots", "home", "home-menu", "yard-menu", "exchange", "locations", "clans", "shop", "computer", "talents", "tutorial", "blackjack", "zonk", "upgrader", "poker", "first-steps", "craft", "fortune"] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];
/** the newcomer's first steps (pick a find, do a task, hit a boss, throw the dice) end with this gift, once */
/** Баба Зина's steps that need something to be done (the user 2026-12-01): given once, when the step starts */
export const GUIDE_GIFTS: Record<string, { reward: import("./rewards.ts").Reward; talents?: number }> = {
  // the first master's five parts: 1 120 + 1 250 + 1 304 + 1 370 папирос and 2 ₽
  master: { reward: { currencies: { PAP: 5_100, RUB: 2 } } },
  // ten knives at 4 ₽
  shop: { reward: { currencies: { RUB: 40 } } },
  // «Палка с гвоздями»: five of each of its parts
  craft: { reward: { items: ["board", "nails", "scotch", "rope", "sandpaper"].map((p) => ({ id: `part-${p}`, qty: 5 })) } },
  // the office chair
  room: { reward: { currencies: { RUB: 2_500 } } },
  talent: { reward: {}, talents: 1 },
};
/** the end of the steps: «Пацанский общак» for so many days besides the gift */
export const FIRST_STEPS_OBSHAK = { level: "pacan", days: 7 } as const;
export const FIRST_STEPS_GIFT = { currencies: { RUB: 300 }, items: [{ id: "poker-chip", qty: 3 }, { id: "energy-drink", qty: 3 }] };
