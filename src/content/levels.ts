/**
 * Уровень зависит от набранного авторитета (в коде — xp). Порог уровня N (сколько всего авторитета нужно):
 *   total(N) = round(a·(N−1)^p + b·(N−1))
 * Подобрано под таблицу владельца (2026-11-29: 2 ур. — 100, 24 — 5 573, 41 — 16 241, 60 — 33 323, 88 — 72 101):
 *   2 ур. = 100, 10 ур. ≈ 1 350, 50 ур. ≈ 23 000, 100 ур. ≈ 93 000, 200 ур. ≈ 394 000, 500 ур. ≈ 2,7 млн. Потолок 999.
 * Переопределяется через config "levels".
 */
export const LEVELS = { a: 4.37, b: 95.63, p: 2.146, max: 999 };
export type LevelsCfg = typeof LEVELS;

/** Total authority needed to reach level n. */
export function totalForLevel(n: number, cfg: LevelsCfg = LEVELS): number {
  if (n <= 1) return 0;
  const k = n - 1;
  return Math.round(cfg.a * k ** cfg.p + cfg.b * k);
}

/** Level and progress inside the level from total authority. */
export function levelFromXp(totalXp: number, cfg: LevelsCfg = LEVELS): { level: number; into: number; need: number } {
  const xp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (level < cfg.max && xp >= totalForLevel(level + 1, cfg)) level++;
  if (level >= cfg.max) return { level, into: 0, need: 0 };
  const from = totalForLevel(level, cfg);
  return { level, into: xp - from, need: totalForLevel(level + 1, cfg) - from };
}

export const ENERGY = { max: 50, regenMin: 5, start: 50 };
