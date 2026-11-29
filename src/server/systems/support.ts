/*
 * «Поддержка» (the user 2026-11-29): a player writes a complaint, an idea or a bug; the admin reads them in the admin
 * panel («Поддержка») and answers; the answer waits for the player in the same window (a dot on its button until read).
 */
import { GameError, type Queryable } from "../db.ts";
import type { Ctx } from "../core.ts";

export const SUPPORT_KINDS = ["bug", "complaint", "idea"] as const;
export type SupportKind = (typeof SUPPORT_KINDS)[number];
export const SUPPORT_MAX = 1000;
/** messages a player may send a day (the rest wait for tomorrow: no flooding the admin) */
export const SUPPORT_PER_DAY = 5;

export interface SupportTicket { id: number; kind: SupportKind; text: string; at: number; reply: string | null; repliedAt: number | null }

export async function supportSend(ctx: Ctx, kind: SupportKind, raw: string) {
  const text = String(raw ?? "").replace(/\s+\n/g, "\n").trim().slice(0, SUPPORT_MAX);
  if (text.length < 5) throw new GameError("support_short", "Напиши подробнее — хотя бы пару слов");
  const [r] = await ctx.q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM support_tickets WHERE player_id=$1 AND created_at > $2", [ctx.pid, new Date(ctx.now - 86_400_000)]);
  if (Number(r?.n ?? 0) >= SUPPORT_PER_DAY) throw new GameError("support_limit", `Не больше ${SUPPORT_PER_DAY} обращений в сутки — напиши завтра`);
  const [t] = await ctx.q.query<{ id: number }>("INSERT INTO support_tickets (player_id, kind, text, created_at) VALUES ($1,$2,$3,$4) RETURNING id", [ctx.pid, kind, text, new Date(ctx.now)]);
  return { id: Number(t.id) };
}

/** the answers not read yet (the dot on the button) */
export async function supportUnread(q: Queryable, pid: number): Promise<number> {
  const [r] = await q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM support_tickets WHERE player_id=$1 AND reply IS NOT NULL AND NOT reply_seen", [pid]);
  return Number(r?.n ?? 0);
}

/** my messages and the answers (the newest first); the answers count as read now */
export async function supportList(q: Queryable, pid: number): Promise<{ tickets: SupportTicket[]; perDay: number; max: number }> {
  const rows = await q.query<{ id: number; kind: SupportKind; text: string; created_at: Date; reply: string | null; replied_at: Date | null }>(
    "SELECT id, kind, text, created_at, reply, replied_at FROM support_tickets WHERE player_id=$1 ORDER BY id DESC LIMIT 30", [pid]);
  await q.query("UPDATE support_tickets SET reply_seen=true WHERE player_id=$1 AND reply IS NOT NULL AND NOT reply_seen", [pid]);
  return {
    tickets: rows.map((t) => ({ id: Number(t.id), kind: t.kind, text: t.text, at: new Date(t.created_at).getTime(), reply: t.reply, repliedAt: t.replied_at ? new Date(t.replied_at).getTime() : null })),
    perDay: SUPPORT_PER_DAY, max: SUPPORT_MAX,
  };
}

/** the admin panel: the messages (the unanswered first) */
export async function supportAdmin(q: Queryable, open: boolean) {
  const rows = await q.query<{ id: number; player_id: number; name: string; kind: string; text: string; created_at: Date; reply: string | null; replied_at: Date | null; reply_by: string | null }>(
    `SELECT t.id, t.player_id, p.display_name AS name, t.kind, t.text, t.created_at, t.reply, t.replied_at, t.reply_by FROM support_tickets t JOIN players p ON p.id=t.player_id
      ${open ? "WHERE t.reply IS NULL" : ""} ORDER BY (t.reply IS NULL) DESC, t.id DESC LIMIT 200`);
  const [c] = await q.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM support_tickets WHERE reply IS NULL");
  return {
    open: Number(c?.n ?? 0),
    tickets: rows.map((t) => ({ id: Number(t.id), playerId: Number(t.player_id), name: t.name, kind: t.kind, text: t.text, at: new Date(t.created_at).getTime(), reply: t.reply, repliedAt: t.replied_at ? new Date(t.replied_at).getTime() : null, by: t.reply_by })),
  };
}

export async function supportReply(q: Queryable, adminTg: string | number, id: number, raw: unknown) {
  const text = String(raw ?? "").trim().slice(0, 2000);
  if (!text) throw new GameError("bad_request", "Пустой ответ", 400);
  const r = await q.query("UPDATE support_tickets SET reply=$2, replied_at=now(), reply_by=$3, reply_seen=false WHERE id=$1 RETURNING id", [id, text, String(adminTg)]);
  if (!r.length) throw new GameError("not_found", "Нет такого обращения", 404);
  return supportAdmin(q, false);
}
