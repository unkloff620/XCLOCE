import { describe, expect, it } from "vitest";
import { act, freshDb, H, newPlayer } from "./helpers.ts";
import { weaponHitDamage } from "../src/server/systems/combat.ts";

describe("craft level 3: the timed boost (the user 2026-11-29)", () => {
  it("in the stash: +150 to the knife always, +300 more for 8 hours when switched on, then 12 hours of reload", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    const T = Date.UTC(2026, 11, 1, 10);
    const bare = await weaponHitDamage(db, p, "keyboard", T);
    await expect(act(db, p, "craft_boost_on", { id: "craft3-mech-fist" }, T)).rejects.toMatchObject({ code: "not_in_stash" });
    await db.query("INSERT INTO player_craft_box (player_id, slot, item_id) VALUES ($1, 0, 'craft3-mech-fist')", [p]);
    const perm = await weaponHitDamage(db, p, "keyboard", T);
    expect(perm).toBeGreaterThan(bare);
    const r = await act(db, p, "craft_boost_on", { id: "craft3-mech-fist" }, T);
    expect(r.result.boosts[0]).toMatchObject({ id: "craft3-mech-fist", weapon: "keyboard", damage: 300, on: true });
    const boosted = await weaponHitDamage(db, p, "keyboard", T + H);
    expect(boosted - perm).toBeGreaterThanOrEqual(300);
    expect((boosted - perm) / (perm - bare)).toBeCloseTo(2, 1); // 300 against 150, the same multipliers
    await expect(act(db, p, "craft_boost_on", { id: "craft3-mech-fist" }, T + H)).rejects.toMatchObject({ code: "boost_on" });
    expect(await weaponHitDamage(db, p, "keyboard", T + 8 * H)).toBe(perm);
    await expect(act(db, p, "craft_boost_on", { id: "craft3-mech-fist" }, T + 19 * H)).rejects.toMatchObject({ code: "boost_reload" });
    await act(db, p, "craft_boost_on", { id: "craft3-mech-fist" }, T + 20 * H);
    expect(r.state.player.craftBoosts).toHaveLength(1);
  });
});
