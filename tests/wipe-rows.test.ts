import { describe, expect, it } from "vitest";
import { freshDb } from "./helpers.ts";

// a wipe empties every table but config: the one-row tables must come back by themselves
describe("one-row tables after a wipe", () => {
  it("notify_runs: the run is claimed again (and throttled after that)", async () => {
    const db = await freshDb();
    await db.query("DELETE FROM notify_runs");
    const sql = "INSERT INTO notify_runs (id, at) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET at = EXCLUDED.at WHERE notify_runs.at < $2 RETURNING id";
    const now = Date.UTC(2026, 11, 1, 12);
    expect((await db.query(sql, [new Date(now), new Date(now - 60_000)])).length).toBe(1);
    expect((await db.query(sql, [new Date(now + 1000), new Date(now + 1000 - 60_000)])).length).toBe(0);
    expect((await db.query(sql, [new Date(now + 120_000), new Date(now + 60_000)])).length).toBe(1);
  });
});
