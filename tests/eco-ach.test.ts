import { describe, expect, it } from "vitest";
import { freshDb, newPlayer, setMoney } from "./helpers.ts";
import { statsFor } from "../src/server/systems/achievements.ts";
import { ACHIEVEMENTS } from "../src/content/achievements.ts";

// «Экономика»: the money saved up — what is in the wallet now, not what was ever gained
describe("«Экономика» achievements", () => {
  it("count the wallet as it is", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    await setMoney(db, p, "PAP", 12_345);
    await setMoney(db, p, "RUB", 7_494);
    const s = await statsFor(db, p);
    expect(s["have:PAP" as keyof typeof s]).toBe(12_345);
    expect(s["have:RUB" as keyof typeof s]).toBe(7_494);
    const eco = ACHIEVEMENTS.filter((a) => a.id.startsWith("earn-"));
    expect(eco.length).toBeGreaterThan(0);
    expect(eco.every((a) => a.stat.startsWith("have:"))).toBe(true);
  });
});
