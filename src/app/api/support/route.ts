export const runtime = "nodejs";
export const dynamic = "force-dynamic";
import { authedRoute } from "../../../server/http.ts";
import { supportList } from "../../../server/systems/support.ts";

/** «Поддержка»: my messages and the answers (read now). */
export const GET = authedRoute("support", async ({ db, playerId }) => supportList(db, playerId));
