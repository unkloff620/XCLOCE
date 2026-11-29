import type { Reward } from "./rewards.ts";
import { ACH_BOX_COST } from "./ach-box.ts";

/*
 * «Календарь»: a «делюга» a day, the same for every player. Day N of the month (Moscow) has the N-th task of
 * MONTHLY_TASKS (a month of 28–31 days uses the first 28–31). Done that day → the day is closed. A day that passed
 * unclosed can be bought out for MONTHLY_SKIP_PRICE SOL. Closed days open the rewards: 2, 5, 10, 20 and the chest
 * for every day of the month.
 */

/** what the server counts (server/systems/monthly.ts monthTick) */
export type MonthKind =
  | "hits" | "damage" | "kill" | "yard" | "steps" | "energy" | "stash" | "craft"
  | "poker" | "zonk" | "roach" | "bj" | "bj_win" | "slots" | "upgrader" | "buy"
  | "spit" | "pump" | "fight" | "social";

export interface MonthTask {
  kind: MonthKind;
  target: number;
  title: string;
  href?: string;
  hint?: string;
  /** «kill»: this boss only (none: any boss) */
  boss?: string;
  /** «kill»: in this mode only */
  mode?: "pacan" | "blat" | "avtor";
}

const kill = (boss: string | undefined, title: string, mode?: MonthTask["mode"]): MonthTask =>
  ({ kind: "kill", target: 1, title, href: "/bosses", boss, mode, hint: "Засчитывается любая победа, где ты в бою" });

/** day 1 … day 31; the kills — only the easy bosses (Дацкоу, Кедр, Мугонатор): a newcomer closes them alone (the user 2026-11-22) */
export const MONTHLY_TASKS: MonthTask[] = [
  { kind: "hits", target: 20, title: "Ударь босса 20 раз", href: "/bosses" },
  { kind: "yard", target: 5, title: "Подбери 5 вещей во дворе", href: "/yard" },
  { kind: "spit", target: 3, title: "Харкни в 3 игроков", href: "/rating", hint: "Рейтинг → профиль игрока" },
  kill("datsik", "Убей Дацкоу"),
  { kind: "steps", target: 5, title: "Выполни 5 шагов заданий в локациях", href: "/locations" },
  { kind: "poker", target: 5, title: "Сыграй 5 раздач в покер", href: "/yard", hint: "Стол во дворе → Покер" },
  { kind: "pump", target: 5, title: "Накачай бицуху 5 игрокам", href: "/rating", hint: "Рейтинг → профиль игрока" },
  kill("kedr", "Убей Кедра"),
  { kind: "energy", target: 100, title: "Потрать 100 энергии", href: "/locations" },
  { kind: "roach", target: 2, title: "Прихлопни 2 таракана в зонке", href: "/yard", hint: "Он бегает по раме доски" },
  { kind: "fight", target: 5, title: "Наедь на 5 игроков", href: "/rating", hint: "Рейтинг → профиль игрока" },
  kill("mugo", "Убей Мугонатора"),
  { kind: "craft", target: 1, title: "Скрафти любой предмет", href: "/craft", hint: "Крафт: собери вещь из деталей" },
  { kind: "bj_win", target: 1, title: "Выиграй раунд в блэкджек", href: "/yard", hint: "Стол во дворе → Блэкджек" },
  { kind: "stash", target: 1, title: "Найди нычку", href: "/locations", hint: "Нычки находятся в заданиях локаций" },
  kill("datsik", "Убей Дацкоу"),
  { kind: "slots", target: 10, title: "Крутани однорукого бандита 10 раз", href: "/yard" },
  { kind: "damage", target: 5_000, title: "Нанеси 5 000 урона боссам", href: "/bosses" },
  kill("kedr", "Убей Кедра"),
  { kind: "spit", target: 10, title: "Харкни в 10 игроков", href: "/rating", hint: "Рейтинг → профиль игрока" },
  { kind: "buy", target: 1, title: "Купи что-нибудь в магазине", href: "/shop" },
  kill("mugo", "Убей Мугонатора"),
  { kind: "yard", target: 15, title: "Подбери 15 вещей во дворе", href: "/yard" },
  { kind: "upgrader", target: 3, title: "Крутани апгрейдер 3 раза", href: "/yard", hint: "Автомат «Апгрейдер» во дворе" },
  kill("datsik", "Убей Дацкоу"),
  { kind: "zonk", target: 3, title: "Доиграй 3 партии в зонк", href: "/yard", hint: "Стол во дворе → Зонк" },
  kill("kedr", "Убей Кедра"),
  { kind: "damage", target: 20_000, title: "Нанеси 20 000 урона боссам", href: "/bosses" },
  kill("mugo", "Убей Мугонатора"),
  kill("mugo", "Убей Мугонатора"),
  { kind: "social", target: 15, title: "Наедь, харкни или накачай бицуху 15 раз", href: "/rating", hint: "Рейтинг → профиль игрока" },
];

/** the task of day `d` (1-based) */
export const monthTaskOf = (d: number): MonthTask | undefined => MONTHLY_TASKS[d - 1];

/** a past day not closed: bought out for this (SOL) */
export const MONTHLY_SKIP_PRICE = 1;

/** the month's own tattoo set (content/tattoos.ts): its chest gives the WHOLE set, every piece not got yet
 *  (the user 2026-11-29: «целый сет за декабрь»); a month without one — none */
export const MONTHLY_TATTOO_SETS: Record<string, string> = { "2026-12": "dl-novogodka" };
export const monthTattooSet = (month: string): string | null => MONTHLY_TATTOO_SETS[month] ?? null;

/** the chest for every day of the month (the user's table): roubles, cases, a thing — and the month's whole tattoo set */
export const MONTHLY_CHEST = {
  RUB: [130, 150], cases: [3, 5],
} as const satisfies Record<string, readonly [number, number]>;
/** the 10-days reward: a weapon pack, a different one every month in turn */
export const MONTH_WEAPONS = [{ id: "gpu", qty: 70 }, { id: "keyboard", qty: 80 }, { id: "rug-pull-gun", qty: 50 }] as const;
export const monthWeapon = (month: string) => MONTH_WEAPONS[(Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1) % MONTH_WEAPONS.length];

/** a case = one opening of «Ящик ништяков» (the achievement points it costs, content/ach-box.ts ACH_BOX_COST) */
export const CASE_POINTS = ACH_BOX_COST;

export interface MonthTier { id: string; need: number | "all"; reward: Reward; chest?: true }
export const MONTHLY_TIERS: MonthTier[] = [
  { id: "t2", need: 2, reward: { currencies: { RUB: 30 } } },
  { id: "t5", need: 5, reward: { items: [{ id: "energy-drink", qty: 2 }] } },
  // the weapon of the month (monthWeapon): monthTierReward puts it in
  { id: "t10", need: 10, reward: {} },
  { id: "t20", need: 20, reward: { achPoints: 4 * CASE_POINTS } },
  { id: "all", need: "all", reward: {}, chest: true },
];
/** a tier's reward in this month ("2026-11") */
export const monthTierReward = (t: MonthTier, month: string): Reward => (t.id === "t10" ? { items: [{ ...monthWeapon(month) }] } : t.reward);
/** days to close for a tier in a month of `days` days */
export const tierNeed = (t: MonthTier, days: number) => (t.need === "all" ? days : Math.min(t.need, days));

/** "2026-11" and its length in days */
export const monthKey = (day: string) => day.slice(0, 7);
export const daysInMonth = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
