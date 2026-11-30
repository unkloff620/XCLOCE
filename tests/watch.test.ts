import { describe, expect, it } from "vitest";
import { freshDb, newPlayer } from "./helpers.ts";
import { farmPlayer, farmTop, watchActivity } from "../src/server/admin.ts";

describe("admin «Слежка»", () => {
  it("flags 18+ active hours of 24 and a farm far above the usual", async () => {
    const db = await freshDb();
    const bot = await newPlayer(db);
    const ppl = [await newPlayer(db), await newPlayer(db), await newPlayer(db), await newPlayer(db), await newPlayer(db)];
    for (let h = 0; h < 20; h++) await db.query("INSERT INTO action_log (player_id, type, ok, at) VALUES ($1, 'attack', true, now() - make_interval(hours => $2))", [bot, h]);
    await db.query("INSERT INTO action_log (player_id, type, ok, at) VALUES ($1, 'attack', true, now())", [ppl[0]]);
    const w = await watchActivity(db);
    expect(w.rows[0]).toMatchObject({ id: bot, hours: 20, run: 20, flag: true });
    expect(w.rows.find((r) => r.id === ppl[0])?.flag).toBe(false);
    for (const p of ppl) await db.query("INSERT INTO ledger (player_id, kind, key, delta, reason) VALUES ($1, 'currency', 'RUB', 100, 'yard')", [p]);
    await db.query("INSERT INTO ledger (player_id, kind, key, delta, reason) VALUES ($1, 'currency', 'RUB', 9000, 'bandit:win')", [bot]);
    await db.query("INSERT INTO ledger (player_id, kind, key, delta, reason) VALUES ($1, 'currency', 'RUB', 50000, 'admin:1')", [ppl[1]]);
    const f = await farmTop(db, "RUB", 24);
    expect(f.rows[0]).toMatchObject({ id: bot, got: 9000, flag: true });
    expect(f.rows.find((r) => r.id === ppl[1])?.got).toBe(100); // the admin's grant does not count
    expect(f.sources[0]).toMatchObject({ reason: "bandit:win", got: 9000 });
    const one = await farmPlayer(db, bot, 24);
    expect(one.rows[0]).toMatchObject({ key: "RUB", reason: "bandit:win", got: 9000 });
  });
});

describe("«Слежка»: authority by its source", () => {
  it("every authority granted is written with its reason; the farm top and the player's sources show it", async () => {
    const { freshDb, newPlayer } = await import("./helpers.ts");
    const { grantReward } = await import("../src/server/core.ts");
    const { loadConfig } = await import("../src/server/config.ts");
    const admin = await import("../src/server/admin.ts");
    const db = await freshDb();
    const p = await newPlayer(db);
    const ctx = { q: db, pid: p, now: Date.now(), cfg: await loadConfig(db), rng: Math.random } as never;
    await grantReward(ctx, { xp: 500 }, "location:yard");
    await grantReward(ctx, { xp: 120 }, "zonk_bag:kosti");
    const top = await admin.farmTop(db, "xp", 24);
    expect(JSON.stringify(top)).toContain("620");
    const me = await admin.farmPlayer(db, p, 24);
    expect(me.rows.filter((r) => r.kind === "xp").map((r) => r.got).sort((a, b) => a - b)).toEqual([120, 500]);
  });
});
