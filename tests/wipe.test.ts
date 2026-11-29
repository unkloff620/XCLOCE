import { describe, expect, it } from "vitest";
import { act, freshDb, newPlayer, setMoney } from "./helpers.ts";
import { wipeAll, wipePreview } from "../src/server/admin.ts";
import { loadConfig, resetConfigCache } from "../src/server/config.ts";

const T = Date.UTC(2026, 10, 29, 12);

describe("«Вайп»", () => {
  it("only with the word; then every player and everything of theirs is gone, the settings stay, the devices are told", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    await setMoney(db, p, "RUB", 5000);
    await act(db, p, "support_send", { kind: "idea", text: "Сделайте вайп" }, T);
    await db.query("INSERT INTO config (key, value) VALUES ('fortune', '{\"on\":false}') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
    await db.query("INSERT INTO admin_log (admin_tg, player_id, op, info) VALUES (1, NULL, 'x', '{}')");
    expect((await wipePreview(db)).players).toBe(1);
    await expect(wipeAll(db, 1, "вайп?")).rejects.toMatchObject({ code: "bad_request" });
    const r = await wipeAll(db, 1, "ВАЙП");
    expect(r.players).toBe(1);
    for (const t of ["players", "wallets", "inventory", "support_tickets", "action_log", "fights"]) {
      const [c] = await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${t}`);
      expect([t, Number(c.n)]).toEqual([t, 0]);
    }
    resetConfigCache();
    const cfg = await loadConfig(db);
    expect(cfg.fortune.on).toBe(false);
    expect(cfg.wipeAt).toBe(r.at);
    const [log] = await db.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM admin_log");
    expect(Number(log.n)).toBe(2);
    // a new entry: a new player from scratch, and the state tells the device about the wipe
    const p2 = await newPlayer(db);
    const s = await act(db, p2, "support_send", { kind: "idea", text: "Я новый игрок" }, T + 1000);
    expect(s.state.wipeAt).toBe(r.at);
  });
});
