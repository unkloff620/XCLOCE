import { describe, expect, it } from "vitest";
import { freshDb, newPlayer } from "./helpers.ts";

describe("numbers past the INT range (bosses of 200 000 000 000 coming)", () => {
  it("a fight's health and one hit fit", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    await db.query("INSERT INTO fights (player_id, boss_id, hp_max, start_total, start_seq, ends_at, day) VALUES ($1, 'solntse', 1200000000000, 0, 0, now(), current_date)", [p]);
    const [f] = await db.query<{ id: number; hp_max: string }>("SELECT id, hp_max FROM fights WHERE player_id=$1", [p]);
    expect(Number(f.hp_max)).toBe(1_200_000_000_000);
    await db.query("INSERT INTO boss_hits (boss_id, seq, player_id, fight_id, weapon, damage) VALUES ('solntse', 1, $1, $2, 'gpu', 50000000000)", [p, f.id]);
    const [h] = await db.query<{ s: string }>("SELECT SUM(damage)::bigint AS s FROM boss_hits WHERE player_id=$1", [p]);
    expect(Number(h.s)).toBe(50_000_000_000);
  });
});
