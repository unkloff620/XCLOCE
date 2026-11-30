import { it, expect } from "vitest";
import { freshDb } from "./helpers.ts";
import { costs, costsSave } from "../src/server/costs.ts";
it("costs: transfers back and what is still owed", async () => {
  const db = await freshDb();
  const c0 = await costs(db);
  const r = await costsSave(db, { subs: c0.subs, feePct: c0.feePct, repaid: [{ date: "2026-11-20", usd: 100, note: "Вася" }, { date: "2026-11-28", usd: 50.5 }] });
  expect(r.total.repaid).toBe(150.5);
  expect(r.total.owed).toBeCloseTo(Math.max(0, r.total.spent - 150.5), 2);
  expect(r.repaid).toHaveLength(2);
});
