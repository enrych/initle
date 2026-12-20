// Rate limits (#20): every limited action in one table, enforced by one middleware on the Workers Rate Limiting
// binding (counters per Cloudflare location and approximate: fine for abuse protection, not for billing).
//
// Every visitor has an account from their first request (#44), so actions are limited per account: two players
// behind one IP (carrier NAT, college Wi-Fi) never share a budget. IP is a key only where there is no account:
// creating one, or a request that has none (no token, or its IP is over the new-account backstop). Every IP key
// runs on the same generous, NAT-sized budget, so an IP is never held to a per-person number.
//
// A budget is the binding's (`ratelimits` in wrangler.jsonc); each action counts separately within it.
import { createMiddleware } from "hono/factory";
import { type AppEnv, error } from "./http";
import { writesPaused } from "./maintenance";
import { type MayCreate, accountFor, readToken, requestIp } from "./social";

export type LimiterBinding = "IP_LIMITER" | "PLAY_LIMITER" | "WRITE_LIMITER";

/** What each binding allows per key (mirrors wrangler.jsonc; test/limits.test.ts checks they agree). */
export const BUDGETS: Record<LimiterBinding, { limit: number; period: 60 }> = {
  // Per IP. Sized for carrier NAT, where thousands of phones share one address: 5 new accounts a second.
  IP_LIMITER: { limit: 300, period: 60 },
  // Per account, per action: one a second, 2-3x the fastest human typing guesses.
  PLAY_LIMITER: { limit: 60, period: 60 },
  // Per account, per action: a person makes a handful of rooms, friends or invites a minute, not 20.
  WRITE_LIMITER: { limit: 20, period: 60 },
};

/** The table: every limited action, its key and its binding. */
export const LIMITS = {
  account: { key: "ip", binding: "IP_LIMITER" }, // a new player row (no identity yet)
  daily: { key: "account", binding: "PLAY_LIMITER" }, // POST /api/daily/guess
  solo: { key: "account", binding: "PLAY_LIMITER" }, // POST /api/solo/next, /api/solo/guess
  "invite-answer": { key: "account", binding: "PLAY_LIMITER" }, // POST /api/invites/:id/accept|decline
  room: { key: "account", binding: "WRITE_LIMITER" }, // POST /api/rooms
  invite: { key: "account", binding: "WRITE_LIMITER" }, // POST /api/rooms/:code/invites, POST /api/rooms with invites
  friend: { key: "account", binding: "WRITE_LIMITER" }, // POST/DELETE /api/friends
  profile: { key: "account", binding: "WRITE_LIMITER" }, // POST /api/me
  "delete-account": { key: "account", binding: "WRITE_LIMITER" }, // DELETE /api/me
  push: { key: "account", binding: "WRITE_LIMITER" }, // POST/DELETE /api/push
  auth: { key: "account", binding: "WRITE_LIMITER" }, // POST /api/auth/google/start, /api/auth/signout
} as const satisfies Record<string, { key: "ip" | "account"; binding: LimiterBinding }>;

export type Action = keyof typeof LIMITS;
type AccountAction = { [A in Action]: (typeof LIMITS)[A]["key"] extends "account" ? A : never }[Action];

/**
 * Whether `action` by `who` is within budget (and counts it). An account key for an account action; an IP for
 * `account`, or for an account action by a request without one (then on IP_LIMITER). Fails open if the binding errors.
 */
export async function allowed(env: Env, action: Action, who: { account: string } | { ip: string }): Promise<boolean> {
  const binding: LimiterBinding = "ip" in who ? "IP_LIMITER" : LIMITS[action].binding;
  const key = `${action}:${"ip" in who ? `ip:${who.ip}` : who.account}`;
  try {
    return (await env[binding].limit({ key })).success;
  } catch {
    return true;
  }
}

export const TOO_FAST = "Too many requests. Take a breath and try again in a minute.";

/** The new-account backstop: may a request from `ip` create a player row? Never while writes are paused (maintenance.ts). */
export const newAccountGate =
  (env: Env, ip: string): MayCreate =>
  async () =>
    !writesPaused(env) && allowed(env, "account", { ip });

const NO_CREATE: MayCreate = async () => false;

/**
 * Limits `action` per account; without one, per IP on the backstop budget. Over budget: 429.
 *
 * The account comes from the `player` middleware, or from this isolate's token cache (no D1), or else from one
 * lookup, whose player then goes on the context (`c.var.player`: a Player, or null for none) so the handler doesn't
 * look again, nor ask the new-account backstop twice. `create: false` never makes a player here (POST /api/me
 * makes it itself, after checking the name).
 */
export const limit = (action: AccountAction, { create = true } = {}) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const req = c.req.raw;
    let account = c.var.player?.account_id ?? null;
    if (c.var.player === undefined) {
      const token = readToken(req);
      const found = token ? await accountFor(c.env.DB, token, create ? newAccountGate(c.env, requestIp(req)) : NO_CREATE).catch((e) => (console.error("accountFor", e), undefined)) : null;
      // undefined (D1 trouble): leave the context alone; the handler decides as it always did.
      if (found === null) c.set("player", null);
      else if (found) {
        account = found.accountId;
        if (found.player) c.set("player", found.player);
      }
    }
    const ok = await allowed(c.env, action, account ? { account } : { ip: requestIp(req) });
    if (!ok) return error(429, TOO_FAST);
    await next();
  });
