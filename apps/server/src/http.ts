// Shared by the route files (src/routes/*): responses, body parsing, rate limits, players, analytics visits.
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { ROOM_CODE_RE, localDay } from "@initle/core";
import { track } from "./analytics";
import { newAccountGate } from "./limits";
import { writesPaused } from "./maintenance";
import { type Player, TOO_MANY, accountIdFor, ensurePlayer, readToken, requestIp } from "./social";
import { validZone } from "./zones";

/** Hono's environment: the Worker's bindings. `player`: set by the `player` middleware, or by `limit` when it looked the token up (null: no player). */
export type AppEnv = { Bindings: Env; Variables: { player?: Player | null } };

/** Carries a D1 bookmark both ways: the page sends the last one it got, so its reads see its own writes. */
export const BOOKMARK_HEADER = "x-d1-bookmark";
const BOOKMARK_RE = /^[0-9a-f-]{1,128}$/i;

/**
 * Every /api request runs in one D1 session (read replication, #94). A GET may read from the nearest replica, but
 * never one older than the bookmark the page sent (its own last write, read-your-writes); any other method starts on
 * the primary. A write inside a GET's session still goes to the primary. The response carries the session's bookmark.
 * The Room and the scheduled job use the primary directly.
 */
export const d1Session = createMiddleware<AppEnv>(async (c, next) => {
  const sent = c.req.header(BOOKMARK_HEADER);
  // Sign-in: the Google callback is a GET that writes and arrives without a bookmark (a page load), and the page reads
  // /api/account right after it with none either: both on the primary.
  const read = (c.req.method === "GET" || c.req.method === "HEAD") && !/^\/api\/(auth\/|account$)/.test(c.req.path);
  const session = c.env.DB.withSession(read ? (sent && BOOKMARK_RE.test(sent) ? sent : "first-unconstrained") : "first-primary");
  // Only prepare and batch are used on c.env.DB, and a session has both.
  c.env = { ...c.env, DB: session as unknown as D1Database };
  await next();
  const bookmark = session.getBookmark();
  if (!bookmark) return;
  try {
    c.res.headers.set(BOOKMARK_HEADER, bookmark);
  } catch {
    // An immutable response (a redirect made elsewhere): copy it to add the header.
    c.res = new Response(c.res.body, c.res);
    c.res.headers.set(BOOKMARK_HEADER, bookmark);
  }
});

/** The Worker's ExecutionContext (Hono types its own, narrower one). */
export const ctxOf = (c: Pick<Context, "executionCtx">) => c.executionCtx as ExecutionContext;

export const CODE_RE = ROOM_CODE_RE;

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
export const error = (status: number, message: string) => json({ error: message }, status);
export const notFound = () => error(404, "Not found");

/** An error as one log string: its stack (wrangler prints a bare Error as just "[Error: message]"), and its cause's. */
export function errorText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const own = e.stack ?? `${e.name}: ${e.message}`;
  return e.cause === undefined ? own : `${own}\nCaused by: ${errorText(e.cause)}`;
}

/** The browser's IANA time zone (Intl's resolvedOptions().timeZone), sent with every /api request (#91). */
export const ZONE_HEADER = "x-time-zone";

/** This request's time zone (validated), or null. */
export const requestZone = (req: Request) => validZone(req.headers.get(ZONE_HEADER));

/**
 * Today's Daily number for a player in `zone` (#91, #82 D16): their local date, within a day of UTC's. No zone: UTC.
 * Computed per request, never stored.
 */
export function today(zone?: string | null): number {
  return localDay(zone, Date.now());
}

/** The player's today: the zone this request names, else the one stored for them, else UTC. */
export const playerToday = (req: Request, player?: Player | null) => today(requestZone(req) ?? player?.time_zone);

/** Store the zone this request names as the player's, in the background, when it changed (first visit, travel). */
export function rememberZone(env: Env, ctx: ExecutionContext, req: Request, player: Player | null | undefined) {
  const zone = requestZone(req);
  if (!player || !zone || zone === player.time_zone || writesPaused(env)) return;
  ctx.waitUntil(
    env.DB.prepare("UPDATE players SET time_zone = ? WHERE id = ?")
      .bind(zone, player.id)
      .run()
      .catch((e) => console.error("rememberZone", e)),
  );
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** New player rows are limited per IP (the new-account backstop, limits.ts). */
export const mayCreate = (env: Env, req: Request) => newAccountGate(env, requestIp(req));

/** The player for this request's token (made on its first request, within the per-IP limit), or a 401. */
export async function requirePlayer(env: Env, req: Request, known?: Player | null): Promise<Player | Response> {
  const token = readToken(req);
  if (!token) return error(401, "Missing player token.");
  // `known`: already looked up for this request (c.var.player): no second lookup, no second ask of the backstop.
  return (known !== undefined ? known : await ensurePlayer(env.DB, token, mayCreate(env, req))) ?? error(401, TOO_MANY);
}

/**
 * Every token-bearing request has a player (created on the first one, within the per-IP limit) and counts for
 * analytics. In the background: never slows the response. Pass `player` when the caller already looked it up
 * (null: none, so nothing is sent).
 */
export function visit(env: Env, ctx: ExecutionContext, req: Request, events: Parameters<typeof track>[2] = [], player?: Player | null) {
  const token = readToken(req);
  if (!token) return;
  ctx.waitUntil(
    (player !== undefined ? Promise.resolve(player?.account_id ?? null) : accountIdFor(env.DB, token, mayCreate(env, req)))
      .then((id) => track(env, id, events))
      .catch((e) => console.error("visit failed", e)),
  );
}

// No secret means no way to keep progress: fail closed and loudly rather than let every guess restart the puzzle.

/** The signing secret, or a 503 for `mode` ("Daily", "Solo") when the Worker has none. */
export function progressSecret(env: Env, mode: string): string | Response {
  if (env.PROGRESS_SECRET) return env.PROGRESS_SECRET;
  console.error(`PROGRESS_SECRET is not set: ${mode} is unavailable. Add it with \`wrangler secret put PROGRESS_SECRET\`.`);
  return error(503, `${mode} is unavailable right now. Try again soon.`);
}

