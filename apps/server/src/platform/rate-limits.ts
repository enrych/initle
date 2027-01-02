// Rate limits: every limited action in one table, counted on the Workers Rate Limiting binding (counters per
// Cloudflare location and approximate: fine for abuse protection, not for billing).
//
// Every visitor has an account from their first request, so actions are limited per account: two players behind one
// IP (carrier NAT, college Wi-Fi) never share a budget. IP is a key only where there is no account (creating one, or
// a request that has none: no token, or its IP is over the new-account backstop), and for feedback, which counts per
// IP too: each one is an email to the owner, so a script can't send one from a fresh token every time. What needs no
// account at all is also counted per IP: asking whether a room exists, opening its socket and looking a player up
// take only a room code or a friend code, so a script could walk every code. Every IP budget is NAT-sized, so an IP
// is never held to a per-person number.
//
// A budget is the binding's (`ratelimits` in wrangler.jsonc); each action counts separately within it.
import { createMiddleware } from "hono/factory";
import { resolveClientNetwork } from "./ip-network";
import { logWarning } from "./log";
import { writesPaused } from "./maintenance";
import { requestIp } from "./request";
import { error } from "./responses";

export type LimiterBinding = "IP_LIMITER" | "PLAY_LIMITER" | "WRITE_LIMITER" | "FEEDBACK_LIMITER" | "FEEDBACK_IP_LIMITER";

/** What each binding allows per key (mirrors wrangler.jsonc; test/limits.test.ts checks they agree). */
export const BUDGETS: Record<LimiterBinding, { limit: number; period: 60 }> = {
  // Per IP. Sized for carrier NAT, where thousands of phones share one address: 5 new accounts a second.
  IP_LIMITER: { limit: 300, period: 60 },
  // Per account, per action: one a second, 2-3x the fastest a person types names.
  PLAY_LIMITER: { limit: 60, period: 60 },
  // Per account, per action: a person makes a handful of rooms, friends or invites a minute, not 20.
  WRITE_LIMITER: { limit: 20, period: 60 },
  // Per account: a few messages a minute is plenty for a person (one more after a typo); each one is an email.
  FEEDBACK_LIMITER: { limit: 5, period: 60 },
  // Per IP: feedback is rare, so a NAT's whole crowd sends far fewer than this in a minute.
  FEEDBACK_IP_LIMITER: { limit: 30, period: 60 },
};

/**
 * Every limited action, its key and its binding. `account` is a new player row; the others are named for the routes
 * that use them: solo-game (start, end, reveal), solo-entry, solo-report, daily-game (read, start), daily-entry,
 * daily-report, invite-answer, room (create), invite (a room's invites, or a room made with invites), friend (add,
 * remove), profile (POST /api/me), delete-account (DELETE /api/me), push (subscribe, unsubscribe), reminder-card (POST /api/reminder-card), auth (Google start,
 * sign out), feedback and feedback-ip (POST /api/feedback, per account and per IP), room-lookup (GET /api/rooms/:code,
 * POST /api/rooms/:code/invites, and a room socket's connect), player-lookup (GET /api/players/:code), entity-lookup
 * (GET /api/entities/:entityId), stuck-hint (GET /api/stuck-hints/:initials), result-image (GET /api/daily/result-images/:day/:code, fetched by link previews).
 */
export const LIMITS = {
  account: { key: "ip", binding: "IP_LIMITER" },
  "solo-game": { key: "account", binding: "PLAY_LIMITER" },
  "solo-entry": { key: "account", binding: "PLAY_LIMITER" },
  "solo-report": { key: "account", binding: "PLAY_LIMITER" },
  "daily-game": { key: "account", binding: "PLAY_LIMITER" },
  "daily-entry": { key: "account", binding: "PLAY_LIMITER" },
  "daily-report": { key: "account", binding: "PLAY_LIMITER" },
  "invite-answer": { key: "account", binding: "PLAY_LIMITER" },
  room: { key: "account", binding: "WRITE_LIMITER" },
  invite: { key: "account", binding: "WRITE_LIMITER" },
  friend: { key: "account", binding: "WRITE_LIMITER" },
  profile: { key: "account", binding: "WRITE_LIMITER" },
  "delete-account": { key: "account", binding: "WRITE_LIMITER" },
  push: { key: "account", binding: "WRITE_LIMITER" },
  "reminder-card": { key: "account", binding: "WRITE_LIMITER" },
  auth: { key: "account", binding: "WRITE_LIMITER" },
  feedback: { key: "account", binding: "FEEDBACK_LIMITER" },
  "feedback-ip": { key: "ip", binding: "FEEDBACK_IP_LIMITER" },
  // Every way of asking whether a code is a room shares this one budget: the status check, a room's invites, and a
  // socket's connect in either role (a room answers it; a code that is no room's closes it). A phone checks the status
  // at most 3 times getting into a room and connects at most 9 times a minute while it can't get through (partysocket's
  // backoff), so a full room's 10 phones and its TV on one home IP, all stuck, ask 129 times a minute. At 300 a
  // minute, trying all 160,000 room codes takes an IP 8.9 hours.
  "room-lookup": { key: "ip", binding: "IP_LIMITER" },
  "player-lookup": { key: "ip", binding: "IP_LIMITER" },
  "entity-lookup": { key: "ip", binding: "IP_LIMITER" },
  "stuck-hint": { key: "ip", binding: "IP_LIMITER" },
  "result-image": { key: "ip", binding: "IP_LIMITER" },
} as const satisfies Record<string, { key: "ip" | "account"; binding: LimiterBinding }>;

export type Action = keyof typeof LIMITS;
export type AccountAction = { [A in Action]: (typeof LIMITS)[A]["key"] extends "account" ? A : never }[Action];
export type IpAction = Exclude<Action, AccountAction>;

export const TOO_FAST = "Too many requests. Take a breath and try again in a minute.";

/** Whether this request may create a new player row. Asked only when the token has none. */
export type MayCreate = () => Promise<boolean>;

/**
 * Whether `action` by `who` is within budget (and counts it). An account key for an account action; an IP for an IP
 * action, or for an account action by a request without one (then on IP_LIMITER). An IP is counted as its network
 * (ip-network.ts): an IPv6 address shares its /64's budget. Fails open if the binding errors.
 */
export async function allowed(env: Env, action: Action, who: { account: string } | { ip: string }): Promise<boolean> {
  const binding = bindingFor(action, "ip" in who);
  const key = `${action}:${"ip" in who ? `ip:${resolveClientNetwork(who.ip)}` : who.account}`;
  try {
    return (await env[binding].limit({ key })).success;
  } catch (e) {
    logWarning(`Rate limiter ${binding} failed, allowing ${action}`, e);
    return true;
  }
}

function bindingFor(action: Action, byIp: boolean): LimiterBinding {
  const limit = LIMITS[action];
  return byIp && limit.key === "account" ? "IP_LIMITER" : limit.binding;
}

/** Counts `req` against its IP's budget for `action`: the 429 to answer it with when over budget, else nothing. */
export async function limitRequestByIp(env: Env, action: IpAction, req: Request): Promise<Response | undefined> {
  return (await allowed(env, action, { ip: requestIp(req) })) ? undefined : error(429, TOO_FAST);
}

/** Limits `action` per the request's IP. Over budget: 429. */
export const limitIp = (action: IpAction) =>
  createMiddleware<{ Bindings: Env }>(async (c, next) => {
    const refusal = await limitRequestByIp(c.env, action, c.req.raw);
    if (refusal) return refusal;
    await next();
  });

/** The new-account backstop: may a request from `ip` create a player row? Never while writes are paused. */
export const newAccountGate =
  (env: Env, ip: string): MayCreate =>
  async () =>
    !writesPaused(env) && allowed(env, "account", { ip });

export const NO_CREATE: MayCreate = async () => false;
