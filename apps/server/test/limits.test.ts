import { AVATARS, sha256Hex } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { allowed, BUDGETS, type LimiterBinding, LIMITS } from "../src/platform/rate-limits";
import { count, makePlayer, newToken } from "./helpers";

let n = 0;
/** A fresh client IP per call, so tests never share a budget by accident. */
const freshIp = () => `10.20.${++n >> 8}.${n & 255}`;

async function call(path: string, init: { method?: string; token?: string; ip: string; body?: unknown; env?: Env }) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": init.ip };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://initle.test${path}`, { method: init.method ?? "POST", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    init.env ?? env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

/** How many calls `key` gets on `binding` before it says no (up to `max`). */
async function spend(binding: LimiterBinding, key: string, max: number) {
  let ok = 0;
  for (let i = 0; i < max; i++) if ((await env[binding].limit({ key })).success) ok++;
  return ok;
}

// retry: the limiter counts in fixed windows, so a test that crosses into the next one sees a fresh budget (fresh keys per try).
describe("the limits table", { retry: 1 }, () => {
  it("names a real binding for every action, and IP keys only for new accounts and feedback", () => {
    for (const [action, l] of Object.entries(LIMITS)) {
      expect(env[l.binding], action).toBeDefined();
      expect(l.key === "ip", action).toBe(action === "account" || action === "feedback-ip");
    }
  });

  it("states each binding's budget as wrangler.jsonc sets it", async () => {
    for (const [binding, { limit }] of Object.entries(BUDGETS) as [LimiterBinding, { limit: number }][]) {
      expect(await spend(binding, `test:${binding}:${crypto.randomUUID()}`, limit + 5), binding).toBe(limit);
    }
  });

  it("counts each action and each key separately", async () => {
    const a = { account: crypto.randomUUID() };
    for (let i = 0; i < BUDGETS.PLAY_LIMITER.limit; i++) await allowed(env, "daily", a);
    expect(await allowed(env, "daily", a)).toBe(false);
    expect(await allowed(env, "solo", a)).toBe(true); // another action, same binding
    expect(await allowed(env, "daily", { account: crypto.randomUUID() })).toBe(true); // another account
  });
});

describe("the limit middleware", { retry: 1 }, () => {
  it("gives two players on one IP a budget each", async () => {
    const ip = freshIp();
    const [a, b] = [await makePlayer("Ann"), await makePlayer("Bob")];
    const budget = BUDGETS.WRITE_LIMITER.limit;
    // Ann spends her friend budget (bad codes: a 400 still counts).
    for (let i = 0; i < budget; i++) expect((await call("/api/friends", { token: a.token, ip, body: { code: "x" } })).status).toBe(400);
    const over = await call("/api/friends", { token: a.token, ip, body: { code: "x" } });
    expect(over.status).toBe(429);
    expect(await over.json()).toEqual({ error: "Too many requests. Take a breath and try again in a minute." });
    // Bob, same IP, still has all of his.
    expect((await call("/api/friends", { token: b.token, ip, body: { code: "x" } })).status).toBe(400);
  });

  it("limits a request without an account per IP, on the NAT-sized budget", async () => {
    const ip = freshIp();
    // No account: room creations from one IP get the IP backstop's budget, far above a person's 20.
    let ok = 0;
    for (let i = 0; i < BUDGETS.IP_LIMITER.limit + 5; i++) if (await allowed(env, "room", { ip })) ok++;
    expect(ok).toBe(BUDGETS.IP_LIMITER.limit);
  });

  /** Spend `ip`'s new-account budget down to `left`. */
  const leave = async (ip: string, left: number) => {
    for (let i = 0; i < BUDGETS.IP_LIMITER.limit - left; i++) await allowed(env, "account", { ip });
  };
  /** How many new players `ip` can still make (spends them). */
  const remaining = async (ip: string) => {
    let n = 0;
    while (n < 10 && (await (await call("/api/me", { method: "GET", token: newToken(), ip })).json()) !== null) n++;
    return n;
  };

  it("asks the new-account backstop once per request", async () => {
    const ip = freshIp();
    await leave(ip, 3);
    // Solo with a new token: the limiter makes the player; the handler and analytics reuse it.
    expect((await call("/api/solo/next", { token: newToken(), ip, body: { packs: ["idioms"] } })).status).toBe(200);
    // POST /api/me with a new token: made once, by the handler, after the name checks out.
    expect((await call("/api/me", { token: newToken(), ip, body: { name: "Dee", avatar: AVATARS[0] } })).status).toBe(200);
    expect(await remaining(ip)).toBe(1);
  });

  it("makes no player for a rejected name", async () => {
    const ip = freshIp();
    await leave(ip, 2);
    const t = newToken();
    expect((await call("/api/me", { token: t, ip, body: { name: "   ", avatar: AVATARS[0] } })).status).toBe(400);
    expect(await count("devices", "token_hash = ?", await sha256Hex(t))).toBe(0);
    expect(await remaining(ip)).toBe(2);
  });

  it("over the cap, a request still asks the backstop once", async () => {
    const ip = freshIp();
    await leave(ip, 0);
    // Count the IP binding's uses: one backstop ask (refused), then Solo's own limit, per IP for want of an account.
    let uses = 0;
    const IP_LIMITER = { limit: (o: RateLimitOptions) => (uses++, env.IP_LIMITER.limit(o)) };
    const counted = new Proxy(env, { get: (t, k) => (k === "IP_LIMITER" ? IP_LIMITER : Reflect.get(t, k)) });
    expect((await call("/api/solo/next", { token: newToken(), ip, body: { packs: ["idioms"] }, env: counted })).status).toBe(200);
    expect(uses).toBe(2);
  });

  it("caps new accounts per IP, and only them", async () => {
    const ip = freshIp();
    let made = 0;
    for (let i = 0; i <= BUDGETS.IP_LIMITER.limit; i++) {
      const res = await call("/api/me", { method: "GET", token: newToken(), ip });
      if ((await res.json()) !== null) made++;
    }
    expect(made).toBe(BUDGETS.IP_LIMITER.limit);
    // An existing player on that IP plays on, on their own budget.
    const p = await makePlayer("Cat");
    expect((await call("/api/friends", { token: p.token, ip, body: { code: "x" } })).status).toBe(400);
  });
});
