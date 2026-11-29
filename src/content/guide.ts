/*
 * «Путеводитель» (the user 2026-11-29): where each currency goes, for a player who doesn't know what to spend it on.
 * The guide window (client/guide.tsx) lists the player's currencies, the richest first, each with its uses and a way
 * to them; its button glows when a currency has piled up (PILE) and the guide wasn't opened today.
 */
import type { Currency } from "./currencies.ts";

export interface GuideUse {
  title: string;
  /** one short line: what it gives */
  why: string;
  href: string;
  /** shown only while this is in the game (the state's field) */
  when?: "heist" | "tosya" | "exchange";
}

export const GUIDE: { currency: Currency; uses: GuideUse[] }[] = [
  {
    currency: "RUB",
    uses: [
      { title: "Оружие в магазине", why: "Больше оружия — больше урона по боссам", href: "/shop" },
      { title: "Мастера", why: "Усиление оружия: каждый удар бьёт сильнее", href: "/masters" },
      { title: "Крафт", why: "Вещи из деталей: энергия, бицепс, урон", href: "/craft" },
      { title: "Колесо удачи", why: "Билеты на колесо: вещи, наколки, слитки", href: "/yard/fortune" },
      { title: "Игры во дворе", why: "Бандитский фарт, блэкджек, зонк, дуэли", href: "/yard" },
      { title: "Лагеря", why: "Укрепления лагеря для клана", href: "/clans/raids" },
    ],
  },
  {
    currency: "PAP",
    uses: [
      { title: "Бизнес в локациях", why: "Приносит доход сам, пока тебя нет", href: "/locations" },
      { title: "Хаты и кресла", why: "Новая хата и кресла боссов — в редакторе хаты", href: "/" },
    ],
  },
  {
    currency: "TOOTH",
    uses: [
      { title: "События", why: "Ивенты слева в хате: за зубы там открывают сразу", href: "/" },
      { title: "Обменник", why: "Поменять на нужную валюту", href: "/exchange", when: "exchange" },
    ],
  },
  {
    currency: "TOKEN",
    uses: [
      { title: "Детали у барыги", why: "Детали для крафта", href: "/craft" },
      { title: "Удар без перезарядки", why: "В бою с боссом: крафтовым оружием можно ударить, пока оно перезаряжается", href: "/bosses" },
    ],
  },
  {
    currency: "GOLD",
    uses: [
      { title: "Покер", why: "Раздачи после бесплатных: фишки и кейсы", href: "/yard" },
      { title: "Общак", why: "Подписка: каждый день награда и урон Иглы", href: "/" },
      { title: "Тося", why: "Пирожки с наградами", href: "/event/tosya", when: "tosya" },
      { title: "Зарубы", why: "Пропустить задание", href: "/zarub" },
      { title: "События", why: "Ивенты слева в хате: за слитки там награда больше", href: "/" },
      { title: "Сходняк", why: "Лишние ячейки в клане", href: "/clans" },
    ],
  },
];

/** a currency «piled up» from this much: the guide's button glows (once a day, until opened) */
export const PILE: Record<Currency, number> = { RUB: 3000, PAP: 3000, TOOTH: 25_000, TOKEN: 10, GOLD: 10 };
