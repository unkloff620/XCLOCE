import { describe, expect, it } from "vitest";
import { act, freshDb, H, newPlayer } from "./helpers.ts";
import { weaponHitDamage } from "../src/server/systems/combat.ts";

describe("«Заначка»: the level-3 craft things' timed boost (the user 2026-11-29)", () => {
  it("+150 to the weapon a thing always; switched on: +300 a thing in the stash for 8 hours, then 12 hours of reload", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    const T = Date.UTC(2026, 11, 1, 10);
    const bare = await weaponHitDamage(db, p, "rug-pull-gun", T);
    await expect(act(db, p, "stash_boost_on", {}, T)).rejects.toMatchObject({ code: "not_in_stash" });
    // two «Медвежий рынок» in the stash
    await db.query("INSERT INTO player_craft_box (player_id, slot, item_id) VALUES ($1, 0, 'craft3-bear-market'), ($1, 1, 'craft3-bear-market')", [p]);
    const perm = await weaponHitDamage(db, p, "rug-pull-gun", T);
    expect(perm).toBeGreaterThan(bare);
    const r = await act(db, p, "stash_boost_on", {}, T);
    expect(r.result.stashBoost).toMatchObject({ dmg: { "rug-pull-gun": 600 }, on: true, hours: 8 });
    expect(r.state.player.stashBoost.until).toBe(T + 8 * H);
    const boosted = await weaponHitDamage(db, p, "rug-pull-gun", T + H);
    expect((boosted - perm) / (perm - bare)).toBeCloseTo(2, 1); // 2 × 300 against 2 × 150, the same multipliers
    await expect(act(db, p, "stash_boost_on", {}, T + H)).rejects.toMatchObject({ code: "boost_on" });
    expect(await weaponHitDamage(db, p, "rug-pull-gun", T + 8 * H)).toBe(perm);
    await expect(act(db, p, "stash_boost_on", {}, T + 19 * H)).rejects.toMatchObject({ code: "boost_reload" });
    await act(db, p, "stash_boost_on", {}, T + 20 * H);
  });
});
