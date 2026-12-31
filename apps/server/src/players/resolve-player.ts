// Who is asking: the player behind the request's token, as middleware for the routes, and the signed token handed
// back to a device that doesn't hold its player's yet.
import { TOKEN_HEADER } from "@initle/core";
import { createMiddleware } from "hono/factory";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { type AccountAction, NO_CREATE, TOO_FAST, allowed, newAccountGate } from "../platform/rate-limits";
import { requestIp } from "../platform/request";
import { error } from "../platform/responses";
import type { Player } from "./player";
import { findPlayerByToken } from "./player-repo";
import { type PlayerToken, TokenKind, isTokenOf, readPlayerToken, requirePlayerTokenSecret, signPlayerToken } from "./player-token";
import { ensurePlayer, tooManyPlayersError } from "./players";

/**
 * `player`: who the request plays as once its route is done, set by whatever looked it up (null: no player). The
 * response hands the device that player's signed token when it sent another (sendPlayerToken).
 */
export type PlayerEnv = { Bindings: Env; Variables: { player?: Player | null } };
/** What resolving a player needs of a route's context, whatever else its routes keep there. */
export type PlayerContext = { env: Env; req: { raw: Request }; var: { player?: Player | null }; set: (key: "player", value: Player | null) => void };

export const MISSING_TOKEN = "Missing player token.";

/** New player rows are limited per IP (the new-account backstop). */
export const mayCreate = (env: Env, req: Request) => newAccountGate(env, requestIp(req));

/** The token the request sent, as sent, or a 401. */
export function requireToken(req: Request): string {
  const token = sentToken(req);
  if (!token) throw new HttpError(401, MISSING_TOKEN);
  return token;
}

const sentToken = (req: Request): string | null => req.headers.get(TOKEN_HEADER)?.trim() || null;

/** What the request's token says about it; null when it sent none. A 503 without the secret to read it. */
async function readRequestToken(env: Env, req: Request): Promise<PlayerToken | null> {
  const token = sentToken(req);
  return token === null ? null : readPlayerToken(requirePlayerTokenSecret(env), token);
}

/**
 * The one rule for who a request is: the player already looked up for it, else its token's player, made on its first
 * request within the per-IP limit. Null: no token, or over that limit. Every route resolves its player here (or
 * through `player` or `limit`), so a request never looks up its token twice nor asks the backstop twice.
 */
export async function resolvePlayer(c: PlayerContext): Promise<Player | null> {
  if (c.var.player !== undefined) return c.var.player;
  const token = await readRequestToken(c.env, c.req.raw);
  const found = token && (await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw)));
  c.set("player", found);
  return found;
}

/** The request's player (see resolvePlayer): a 401 without a token, a 429 over the new-player backstop. */
export async function requirePlayer(c: PlayerContext): Promise<Player> {
  requireToken(c.req.raw);
  const found = await resolvePlayer(c);
  if (!found) throw tooManyPlayersError();
  return found;
}

/** The request's player when it has one already (null: none, or no token); never makes one. */
export async function findRequestPlayer(c: PlayerContext): Promise<Player | null> {
  if (c.var.player !== undefined) return c.var.player;
  const token = await readRequestToken(c.env, c.req.raw);
  const found = token && (await findPlayerByToken(c.env.DB, token));
  c.set("player", found);
  return found;
}

/** Needs a player token: sets `player` on the context, or answers 401 (no token) or 429 (over the new-player backstop). */
export const player = createMiddleware<PlayerEnv & { Variables: { player: Player } }>(async (c, next) => {
  await requirePlayer(c);
  await next();
});

/**
 * Limits `action` per account; without one, per IP on the backstop budget. Over budget: 429.
 *
 * A signed token names its account with no D1 at all. Any other token is looked up once, its player (or null for
 * none) going on the context so the handler doesn't look again, nor ask the new-account backstop twice.
 * `create: false` never makes a player here (POST /api/me makes it itself, after checking the name).
 */
export const limit = (action: AccountAction, { create = true } = {}) =>
  createMiddleware<PlayerEnv>(async (c, next) => {
    const account = c.var.player === undefined ? await lookUpAccount(c, create) : (c.var.player?.account_id ?? null);
    const ok = await allowed(c.env, action, account ? { account } : { ip: requestIp(c.req.raw) });
    if (!ok) return error(429, TOO_FAST);
    await next();
  });

/** The request's account id for the limit, setting `player` on the context when it was looked up. D1 trouble: none, context left alone. */
async function lookUpAccount(c: PlayerContext, create: boolean): Promise<string | null> {
  const token = await readRequestToken(c.env, c.req.raw);
  if (!token) {
    c.set("player", null);
    return null;
  }
  if (token.kind === TokenKind.ACCOUNT) return token.accountId;
  try {
    const found = await ensurePlayer(c.env.DB, token, create ? mayCreate(c.env, c.req.raw) : NO_CREATE);
    c.set("player", found);
    return found?.account_id ?? null;
  } catch (e) {
    logFailure("lookUpAccount", e);
    return null;
  }
}

/**
 * After the route: a device that played as a player without holding that player's signed token (a new visitor, a
 * token from before signed tokens, one signed with a rotated secret) is handed it, and the page keeps it. A route
 * that hands out a token itself (signing in) has already set the header.
 */
export const sendPlayerToken = createMiddleware<PlayerEnv>(async (c, next) => {
  await next();
  const me = c.var.player;
  if (!me || c.res.headers.has(TOKEN_HEADER)) return;
  const sent = await readRequestToken(c.env, c.req.raw);
  if (sent && isTokenOf(sent, me.account_id)) return;
  c.res.headers.set(TOKEN_HEADER, await signPlayerToken(requirePlayerTokenSecret(c.env), me.account_id));
});
