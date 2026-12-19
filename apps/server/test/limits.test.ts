import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { BUDGETS, LIMITS, type LimiterBinding, allowed } from "../src/limits";
import { makePlayer, newToken } from "./helpers";

let n = 0;
/** A fresh client IP per call, so tests never share a budget by accident. */
const freshIp = () => `10.20.${++n >> 8}.${n & 255}`;

async function call(path: string, init: { method?: string; token?: string; ip: string; body?: unknown }) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": init.ip };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://initle.test${path}`, { method: init.method ?? "POST", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    env,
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
  it("names a real binding for every action, and IP keys only for new accounts", () => {
    for (const [action, l] of Object.entries(LIMITS)) {
      expect(env[l.binding], action).toBeDefined();
      expect(l.key === "ip", action).toBe(action === "account");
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
    // No token: the plain room creation budget is the IP backstop's, far above a person's 20.
    for (let i = 0; i < BUDGETS.WRITE_LIMITER.limit + 1; i++) await allowed(env, "room", { ip });
    expect(await allowed(env, "room", { ip })).toBe(true);
    expect(await spend("IP_LIMITER", `room:ip:${ip}`, BUDGETS.IP_LIMITER.limit)).toBe(BUDGETS.IP_LIMITER.limit - BUDGETS.WRITE_LIMITER.limit - 2);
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
