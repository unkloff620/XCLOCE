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

describe("«Кислота»: вещь 4 ур. (the user 2026-11-30)", () => {
  it("in the stash, switched on in a fight: the next one hit (a whole pack) ×2, then 72 hours of reload", async () => {
    const { give } = await import("./helpers.ts");
    const db = await freshDb();
    const p = await newPlayer(db);
    const T = Date.UTC(2026, 11, 2, 10);
    await expect(act(db, p, "acid_on", {}, T)).rejects.toMatchObject({ code: "not_in_stash" });
    await db.query("INSERT INTO player_craft_box (player_id, slot, item_id) VALUES ($1, 0, 'craft4-acid')", [p]);
    await give(db, p, "keyboard", 30);
    await act(db, p, "fight_start", { boss: "datsik" }, T);
    const plain = await act(db, p, "attack", { weapon: "keyboard", count: 10 }, T, () => 0.99);
    const r = await act(db, p, "acid_on", {}, T);
    expect(r.result.acid).toMatchObject({ armed: true, armedUntil: T + H, readyAt: T + 72 * H });
    await expect(act(db, p, "acid_on", {}, T)).rejects.toMatchObject({ code: "acid_armed" });
    const hot = await act(db, p, "attack", { weapon: "keyboard", count: 10 }, T, () => 0.99);
    expect(hot.result.damage).toBe(plain.result.damage * 2);
    const after = await act(db, p, "attack", { weapon: "keyboard" }, T, () => 0.99);
    expect(after.result.damage).toBe(plain.result.damage / 10);
    await expect(act(db, p, "acid_on", {}, T + 71 * H)).rejects.toMatchObject({ code: "acid_reload" });
    // switched on and not used within the hour: gone, the reload goes on
    await act(db, p, "acid_on", {}, T + 72 * H);
    await act(db, p, "fight_start", { boss: "datsik" }, T + 72 * H + 61 * 60_000).catch(() => null);
    const late = await act(db, p, "attack", { weapon: "keyboard" }, T + 72 * H + 61 * 60_000, () => 0.99);
    expect(late.result.damage).toBe(plain.result.damage / 10);
  });
});
