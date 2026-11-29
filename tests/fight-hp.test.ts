import { describe, expect, it } from "vitest";
import { freshDb, newPlayer } from "./helpers.ts";

describe("a fight's health past the INT range", () => {
  it("Солнце in «Авторитетный» (6 000 000 000) fits the fights table", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    await db.query("INSERT INTO fights (player_id, boss_id, hp_max, start_total, start_seq, ends_at, day) VALUES ($1, 'solntse', 6000000000, 0, 0, now(), current_date)", [p]);
    const [r] = await db.query<{ hp_max: string }>("SELECT hp_max FROM fights WHERE player_id=$1", [p]);
    expect(Number(r.hp_max)).toBe(6_000_000_000);
  });
});
