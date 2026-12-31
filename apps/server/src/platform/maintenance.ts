// The maintenance switch: the Worker var MAINTENANCE = "writes" pauses every database write, e.g. while the database
// is copied to a new one. Reads and running rooms keep working; nobody's progress is lost.
//   - Every non-GET /api/* answers 503 "back in a minute".
//   - No new players: a new visitor plays on as a guest, as when over the new-player limit (newAccountGate). In a
//     room they're seated without a player (no friend code, nothing saved).
//   - GETs that would write skip it (last seen) or end without it (the Google sign-in callback: "failed").
import { createMiddleware } from "hono/factory";
import { error } from "./responses";

const PAUSED_VALUE = "writes";
const RETRY_AFTER_SEC = "60";
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const writesPaused = (env: { MAINTENANCE?: string }) => env.MAINTENANCE === PAUSED_VALUE;

export const BACK_SOON = "Back in a minute: we're doing some quick maintenance.";

/** Non-GET /api/* answers 503 while writes are paused. */
export const maintenance = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  if (writesPaused(c.env) && !READ_METHODS.has(c.req.method)) {
    return error(503, BACK_SOON, { "retry-after": RETRY_AFTER_SEC });
  }
  await next();
});
