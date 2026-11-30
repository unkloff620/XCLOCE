/*
 * What a weapon really hits for, as the server counts it (systems/combat.ts):
 * (base damage + this weapon's talent damage + the sets + «Заначка» when on) × (1 + room/equipment/trophy bonus) × 2 while «Кислота» waits; crit = × (1.5 + the weapon's «Сила крита» talents), ×2 at most.
 * Every place that shows a weapon's damage uses this, so the number is the same everywhere.
 */
import type { GameState } from "./api.ts";
import { itemById } from "../content/items.ts";
import { BASE_CRIT_MULT } from "../content/home.ts";
import { CRIT_MULT_MAX, critChanceOf, weaponTalentBonus } from "../content/talents.ts";

export interface WeaponStats { base: number; damage: number; bonus: number; flat: number; crit: number; critChance: number }

export function weaponStats(state: GameState | null | undefined, weaponId: string): WeaponStats {
  const base = itemById(weaponId)?.weapon?.damage ?? 0;
  const home = state?.home.bonus ?? { damage: 0, critDamage: 0, critChance: 0 };
  const t = weaponTalentBonus(state?.weaponTalents ?? {}, weaponId);
  const bonus = home.damage;
  // the room's fist bonus and the complete boss sets' bonus (Командате's set: the keyboard +30)
  // «Заначка» switched on: the level-3 craft things in the stash add to their weapons (as the server's craftBoostFlat)
  const sb = state?.player.stashBoost;
  const stash = sb && Date.now() < sb.until ? sb.dmg[weaponId] ?? 0 : 0;
  const flat = t.flat + (weaponId === "fist" ? (home as { fistDamage?: number }).fistDamage ?? 0 : 0) + (state?.setBonus?.[weaponId] ?? 0) + stash;
  // «Кислота» switched on and waiting: the next hit (any weapon, a whole pack) ×2 — the number shows it (the server's acidTake)
  const ac = state?.player.acid;
  const acid = ac && Date.now() < ac.armedUntil ? ac.mult : 1;
  return { base, damage: Math.round((base + flat) * (1 + bonus)) * acid, bonus, flat, crit: Math.min(CRIT_MULT_MAX, BASE_CRIT_MULT + t.critDamage), critChance: critChanceOf(home.critChance, t.critChance) };
}
