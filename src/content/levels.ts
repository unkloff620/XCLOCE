/**
 * Уровень зависит от набранного авторитета (в коде — xp). Порог уровня N (сколько всего авторитета нужно):
 *   total(N) = round(a·(N−1)^p + b·(N−1))
 * Подобрано под таблицу владельца (2026-11-29: 2 ур. — 100, 24 — 5 573, 41 — 16 241, 60 — 33 323, 88 — 72 101):
 *   2 ур. = 100, 10 ур. ≈ 1 350, 50 ур. ≈ 23 000, 100 ур. ≈ 93 000, 200 ур. ≈ 394 000, 500 ур. ≈ 2,7 млн.
 *   Потолка нет (max 0): уровень дальше считается от авторитета.
 * Переопределяется через config "levels".
 */
export const LEVELS = { a: 4.37, b: 95.63, p: 2.146, max: 0 };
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
  const cap = cfg.max > 0 ? cfg.max : Number.MAX_SAFE_INTEGER;
  // the highest level whose threshold is reached: doubling up, then halving
  let lo = 1, hi = 2;
  while (hi < cap && xp >= totalForLevel(hi, cfg)) { lo = hi; hi = Math.min(cap, hi * 2); }
  if (hi >= cap && xp >= totalForLevel(cap, cfg)) return { level: cap, into: 0, need: 0 };
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xp >= totalForLevel(m, cfg)) lo = m; else hi = m; }
  const from = totalForLevel(lo, cfg);
  return { level: lo, into: xp - from, need: totalForLevel(lo + 1, cfg) - from };
}

export const ENERGY = { max: 50, regenMin: 5, start: 50 };
