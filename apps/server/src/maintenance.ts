// The maintenance switch (#93): the Worker var MAINTENANCE = "writes" pauses every database write, e.g. while the
// database is copied to a new one (#82, M2). Reads, Solo and running rooms keep working; nobody's progress is lost.
//   - Every non-GET /api/* except Solo answers 503 "back in a minute" (Solo plays on without keeping its place, #103).
//   - No new players: a new visitor plays on as a guest, as when over the new-player limit (newAccountGate). In a
//     room they're seated without a player (no friend code, nothing saved), as before for that case.
//   - GETs that would write skip it (last seen) or end without it (the Google sign-in callback: "failed").
import { createMiddleware } from "hono/factory";

export const writesPaused = (env: { MAINTENANCE?: string }) => env.MAINTENANCE === "writes";

export const BACK_SOON = "Back in a minute: we're doing some quick maintenance.";

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Non-GET /api/* (but Solo) answers 503 while writes are paused. */
export const maintenance = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  if (writesPaused(c.env) && !READS.has(c.req.method) && !c.req.path.startsWith("/api/solo/")) {
    return new Response(JSON.stringify({ error: BACK_SOON }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "retry-after": "60" },
    });
  }
  await next();
});
