// Who is asking: the player behind the request's device token, as middleware for the routes.
import { sha256Hex } from "@initle/core";
import { createMiddleware } from "hono/factory";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { type AccountAction, type MayCreate, NO_CREATE, TOO_FAST, allowed, newAccountGate } from "../platform/rate-limits";
import { requestIp } from "../platform/request";
import { error } from "../platform/responses";
import { cachedAccountId, rememberAccount } from "./accounts";
import { type Player, readToken } from "./player";
import { ensurePlayer, tooManyPlayersError } from "./players";

/** `player`: set by the `player` middleware, or by `limit` when it looked the token up (null: no player). */
export type PlayerEnv = { Bindings: Env; Variables: { player?: Player | null } };

export const MISSING_TOKEN = "Missing player token.";

/** New player rows are limited per IP (the new-account backstop). */
export const mayCreate = (env: Env, req: Request) => newAccountGate(env, requestIp(req));

/** The request's device token, or a 401. */
export function requireToken(req: Request): string {
  const token = readToken(req);
  if (!token) throw new HttpError(401, MISSING_TOKEN);
  return token;
}

/**
 * The one rule for who a request is: `known`, the player already looked up for it (c.var.player; null: none), else
 * its token's player, made on its first request within the per-IP limit. Null: no token, or over that limit.
 * Every route resolves its player here, so a request never looks up its token twice nor asks the backstop twice.
 */
export async function resolvePlayer(env: Env, req: Request, known?: Player | null): Promise<Player | null> {
  if (known !== undefined) return known;
  const token = readToken(req);
  return token ? ensurePlayer(env.DB, token, mayCreate(env, req)) : null;
}

/** The player for this request's token (see resolvePlayer): a 401 without a token, a 429 over the new-player backstop. */
export async function requirePlayer(env: Env, req: Request, known?: Player | null): Promise<Player> {
  requireToken(req);
  const player = await resolvePlayer(env, req, known);
  if (!player) throw tooManyPlayersError();
  return player;
}

/** Needs a player token: sets `player` on the context, or answers 401 (no token) or 429 (over the new-player backstop). */
export const player = createMiddleware<PlayerEnv & { Variables: { player: Player } }>(async (c, next) => {
  c.set("player", await requirePlayer(c.env, c.req.raw, c.var.player));
  await next();
});

/**
 * The account behind this token, creating the player for a new visitor (null if `mayCreate` refuses). From this
 * isolate's cache when it can (no D1); `player` is set only when it was looked up, so a caller can reuse it.
 */
export async function accountFor(db: D1Database, token: string, mayCreate: MayCreate): Promise<{ accountId: string; player?: Player } | null> {
  const hash = await sha256Hex(token);
  const cached = cachedAccountId(hash);
  if (cached) return { accountId: cached };
  const found = await ensurePlayer(db, token, mayCreate);
  if (!found) return null;
  rememberAccount(hash, found.account_id);
  return { accountId: found.account_id, player: found };
}

/**
 * Limits `action` per account; without one, per IP on the backstop budget. Over budget: 429.
 *
 * The account comes from the `player` middleware, or from this isolate's token cache (no D1), or else from one
 * lookup, whose player then goes on the context (`c.var.player`: a Player, or null for none) so the handler doesn't
 * look again, nor ask the new-account backstop twice. `create: false` never makes a player here (POST /api/me makes
 * it itself, after checking the name).
 */
export const limit = (action: AccountAction, { create = true } = {}) =>
  createMiddleware<PlayerEnv>(async (c, next) => {
    const req = c.req.raw;
    const account = c.var.player === undefined ? await lookUpAccount(c, create) : (c.var.player?.account_id ?? null);
    const ok = await allowed(c.env, action, account ? { account } : { ip: requestIp(req) });
    if (!ok) return error(429, TOO_FAST);
    await next();
  });

/** The request's account id for the limit, setting `player` on the context when it was looked up. D1 trouble: none, context left alone. */
async function lookUpAccount(c: { env: Env; req: { raw: Request }; set: (key: "player", value: Player | null) => void }, create: boolean): Promise<string | null> {
  const req = c.req.raw;
  const token = readToken(req);
  if (!token) {
    c.set("player", null);
    return null;
  }
  try {
    const found = await accountFor(c.env.DB, token, create ? mayCreate(c.env, req) : NO_CREATE);
    if (!found) {
      c.set("player", null);
      return null;
    }
    if (found.player) c.set("player", found.player);
    return found.accountId;
  } catch (e) {
    logFailure("accountFor", e);
    return null;
  }
}
