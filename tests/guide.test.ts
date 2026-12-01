import { describe, expect, it } from "vitest";
import { act, freshDb, newPlayer, wallet } from "./helpers.ts";

describe("Баба Зина's steps (the user 2026-12-01)", () => {
  it("a step's gift once; none after the steps are done; the end gives «Пацанский общак» for a week", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    const T = Date.UTC(2026, 11, 2, 10);
    const rub = await wallet(db, p, "RUB");
    const a = await act(db, p, "guide_step", { step: "room" }, T);
    expect(a.result.reward.currencies.RUB).toBe(2500);
    expect(await wallet(db, p, "RUB")).toBe(rub + 2500);
    const again = await act(db, p, "guide_step", { step: "room" }, T);
    expect(again.result.reward).toBeNull();
    await act(db, p, "guide_step", { step: "talent" }, T);
    const [t] = await db.query<{ talents: number }>("SELECT talents FROM players WHERE id=$1", [p]);
    expect(Number(t.talents)).toBeGreaterThanOrEqual(1);
    const g = await act(db, p, "starter_gift", {}, T);
    expect(g.result.obshak).toMatchObject({ level: "pacan", days: 7 });
    const [o] = await db.query<{ level: string; until: Date }>("SELECT level, until FROM obshak WHERE player_id=$1", [p]);
    expect(o.level).toBe("pacan");
    expect(new Date(o.until).getTime()).toBe(T + 7 * 86_400_000);
    // done: no more step gifts
    expect((await act(db, p, "guide_step", { step: "shop" }, T)).result.reward).toBeNull();
  });
});
