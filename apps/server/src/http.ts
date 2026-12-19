// Shared by the route files (src/routes/*): responses, body parsing, rate limits, players, analytics visits.
import type { Context } from "hono";
import { ROOM_CODE_RE, dayNumber } from "@initle/core";
import { track } from "./analytics";
import { type Player, TOO_MANY, accountIdFor, ensurePlayer, newPlayerGate, readToken, requestIp } from "./social";

/** Hono's environment: the Worker's bindings, and the player once the `player` middleware has found one. */
export type AppEnv = { Bindings: Env; Variables: { player: Player } };

/** The Worker's ExecutionContext (Hono types its own, narrower one). */
export const ctxOf = (c: Context<AppEnv>) => c.executionCtx as ExecutionContext;

export const CODE_RE = ROOM_CODE_RE;

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
export const error = (status: number, message: string) => json({ error: message }, status);
export const notFound = () => error(404, "Not found");

export function today(): number {
  return dayNumber(Date.now());
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** Rate limit via the Workers Rate Limiting binding: per IP, or per `key` (a player id). Fails open if the binding errors. */
export async function limited(limiter: RateLimit, req: Request | string, scope: string): Promise<Response | null> {
  const who = typeof req === "string" ? req : (req.headers.get("cf-connecting-ip") ?? "local");
  try {
    const { success } = await limiter.limit({ key: `${scope}:${who}` });
    return success ? null : error(429, "Too many requests. Take a breath and try again in a minute.");
  } catch {
    return null;
  }
}

/** New player rows are limited per IP (see social.ts newPlayerGate). */
export const mayCreate = (env: Env, req: Request) => newPlayerGate(env.CREATE_LIMITER, requestIp(req));

/** The player for this request's token (made on its first request, within the per-IP limit), or a 401. */
export async function requirePlayer(env: Env, req: Request): Promise<Player | Response> {
  const token = readToken(req);
  if (!token) return error(401, "Missing player token.");
  return (await ensurePlayer(env.DB, token, mayCreate(env, req))) ?? error(401, TOO_MANY);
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

/** Path segment `i` exactly as sent: Hono percent-decodes its params, but routes match the raw path. */
export const segment = (path: string, i: number) => path.split("/")[i]!;
