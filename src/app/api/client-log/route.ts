export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { allow, clientKey, json } from "../../../server/http.ts";

/**
 * A short note from a phone about something that went wrong there (no database): written to the server's log only —
 * e.g. a vibration that ran with no touch (client/telegram.ts), to find what keeps calling it.
 */
export async function POST(req: Request) {
  // a few notes a minute from one address at most: the log can't be flooded through here
  if (!allow("log:" + clientKey(req), 5, 0.1)) return json({ ok: false }, 429);
  try {
    const b = (await req.json()) as { kind?: unknown; detail?: unknown };
    console.warn(JSON.stringify({ event: "client.log", kind: String(b.kind ?? "").slice(0, 40), detail: String(b.detail ?? "").slice(0, 1500) }));
  } catch { /* a bad note: nothing */ }
  return json({ ok: true });
}
