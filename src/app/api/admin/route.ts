export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { adminRoute, num, oneOf } from "../../../server/http.ts";
import * as admin from "../../../server/admin.ts";
import { costs, costsSave } from "../../../server/costs.ts";
import { combosAdmin } from "../../../server/systems/combo.ts";
import { supportAdmin, supportReply } from "../../../server/systems/support.ts";

const OPS = ["me", "dashboard", "players", "player", "actions", "admin_log", "edit", "events", "event_save", "event_delete", "exchange_schedule", "exchange_schedule_save", "event_bosses", "event_boss_set", "boss_limit_reset_all", "maintenance", "maintenance_set", "fortune", "fortune_set", "monthly", "monthly_set", "raids", "raids_set", "combos", "tosya", "tosya_set", "broadcast", "funnel", "costs", "costs_save", "support", "support_reply", "wipe_preview", "wipe", "watch", "farm", "farm_player"] as const;
const optNum = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : num(v, "number"));
const optStr = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 100) : undefined);

/** One endpoint for the admin panel: { op, ... }. Guarded by an admin session (see adminRoute). */
export const POST = adminRoute("admin", async ({ db, body, adminTg }) => {
  switch (oneOf(body.op, OPS, "op")) {
    case "me": return { tg: adminTg };
    case "dashboard": return admin.dashboard(db);
    case "players": return admin.players(db, { q: optStr(body.q), sort: body.sort ? oneOf(body.sort, admin.PLAYER_SORTS, "sort") : undefined, offset: optNum(body.offset), banned: body.banned === true });
    case "player": return admin.player(db, num(body.id, "id"));
    case "actions": return admin.actions(db, { playerId: optNum(body.playerId), type: optStr(body.type), failed: body.failed === true, before: optNum(body.before), sinceHours: optNum(body.sinceHours) });
    case "admin_log": return admin.adminLog(db, optNum(body.before));
    case "events": return admin.events(db);
    case "event_save": return admin.eventSave(db, adminTg, (body.event ?? {}) as admin.EventInput);
    case "event_delete": return admin.eventDelete(db, num(body.id, "id"));
    case "exchange_schedule": return admin.exchangeSchedule(db);
    case "exchange_schedule_save": return admin.exchangeScheduleSave(db, body.schedule);
    case "event_bosses": return admin.eventBosses(db);
    case "event_boss_set": return admin.eventBossSet(db, body.id, body.on);
    case "costs": return costs(db);
    case "wipe_preview": return admin.wipePreview(db);
    case "wipe": return admin.wipeAll(db, adminTg, body.word);
    case "support": return supportAdmin(db, body.open === true);
    case "support_reply": return supportReply(db, adminTg, num(body.id, "id"), body.text);
    case "costs_save": return costsSave(db, body.costs);
    case "funnel": return admin.funnel(db, optNum(body.days) ?? 30);
    case "watch": return admin.watchActivity(db);
    case "farm": return admin.farmTop(db, oneOf(body.key ?? "RUB", admin.FARM_KEYS, "key"), optNum(body.hours) ?? 24);
    case "farm_player": return admin.farmPlayer(db, num(body.id, "id"), optNum(body.hours) ?? 24);
    case "broadcast": return admin.broadcast(db, adminTg, body.text, body.test === true);
    case "tosya": return admin.tosya(db);
    case "tosya_set": return admin.tosyaSet(db, body.mode);
    case "maintenance": return admin.maintenance(db);
    case "maintenance_set": return admin.maintenanceSet(db, adminTg, body.on === true, body.text);
    case "fortune": return admin.fortuneAdmin(db);
    case "fortune_set": return admin.fortuneSet(db, adminTg, body);
    case "monthly": return admin.monthlyAdmin(db);
    case "monthly_set": return admin.monthlySet(db, adminTg, body);
    case "raids": return admin.raidsAdmin(db);
    case "combos": return combosAdmin(db);
    case "raids_set": return admin.raidsSet(db, adminTg, body);
    case "boss_limit_reset_all": return admin.bossLimitResetAll(db, adminTg);
    case "edit": {
      const e = body.edit as Record<string, unknown> | undefined;
      oneOf(e?.op, admin.EDIT_OPS, "edit.op");
      return admin.edit(db, adminTg, num(body.id, "id"), e as unknown as admin.Edit);
    }
  }
});
