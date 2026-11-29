import { describe, expect, it } from "vitest";
import { act, freshDb, newPlayer } from "./helpers.ts";
import { SUPPORT_PER_DAY, supportAdmin, supportList, supportReply } from "../src/server/systems/support.ts";

const T = Date.UTC(2026, 10, 29, 12);

describe("«Поддержка»", () => {
  it("a player writes, the admin answers, the answer waits for the player (unread until the list is opened)", async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    await expect(act(db, p, "support_send", { kind: "idea", text: "ок" }, T)).rejects.toMatchObject({ code: "support_short" });
    const s = await act(db, p, "support_send", { kind: "bug", text: "Не открывается колесо удачи" }, T);
    expect(s.result.id).toBeGreaterThan(0);
    expect(s.state.supportUnread).toBe(0);
    const adm = await supportAdmin(db, true);
    expect(adm.open).toBe(1);
    expect(adm.tickets[0]).toMatchObject({ kind: "bug", text: "Не открывается колесо удачи", reply: null });
    await supportReply(db, 1, adm.tickets[0].id, "Починили, спасибо!");
    expect((await supportAdmin(db, true)).open).toBe(0);
    const after = await act(db, p, "support_send", { kind: "idea", text: "Добавьте общий чат" }, T + 1000);
    expect(after.state.supportUnread).toBe(1);
    const mine = await supportList(db, p);
    expect(mine.tickets.map((t) => t.reply)).toEqual([null, "Починили, спасибо!"]);
    const again = await act(db, p, "support_send", { kind: "complaint", text: "Игрок N ругается" }, T + 2000);
    expect(again.state.supportUnread).toBe(0);
  });

  it(`no more than ${SUPPORT_PER_DAY} messages a day`, async () => {
    const db = await freshDb();
    const p = await newPlayer(db);
    for (let i = 0; i < SUPPORT_PER_DAY; i++) await act(db, p, "support_send", { kind: "idea", text: `Идея номер ${i}` }, T + i);
    await expect(act(db, p, "support_send", { kind: "idea", text: "Ещё одна идея" }, T + 100)).rejects.toMatchObject({ code: "support_limit" });
    await act(db, p, "support_send", { kind: "idea", text: "Ещё одна идея" }, T + 86_400_000 + 1000);
  });
});
