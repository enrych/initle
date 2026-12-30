// A new device's first requests (#77): the page sends its first call alone and the rest with the token it was handed
// (apps/web http.ts), so they converge on one player; and a 500 always logs its cause.
import { TOKEN_HEADER } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { count, newToken } from "./helpers";

let n = 0;
const freshIp = () => `10.77.${++n >> 8}.${n & 255}`;

async function get(path: string, token: string, ip: string, e: Env = env) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { headers: { [TOKEN_HEADER]: token, "cf-connecting-ip": ip } }), e, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

afterEach(() => vi.restoreAllMocks());

describe("a new device's first requests", () => {
  it("converge on one player once the first has handed the device its token, on any route", async () => {
    const ip = freshIp();
    const first = await get("/api/me", newToken(), ip);
    const token = first.headers.get(TOKEN_HEADER)!;
    const { id } = (await first.json()) as { id: string };
    // What the app does on open: GET /api/me alongside routes that look the player up through the limiter or `visit`.
    const paths = ["/api/me", "/api/leaderboard", "/api/friends", "/api/me", "/api/account", "/api/me"];
    const res = await Promise.all(paths.map((p) => get(p, token, ip)));
    expect(res.map((r) => r.status)).toEqual(paths.map(() => 200));
    const ids = new Set(await Promise.all(res.filter((_, i) => paths[i] === "/api/me").map(async (r) => ((await r.json()) as { id: string }).id)));
    expect(ids).toEqual(new Set([id]));
    expect(await count("players", "friend_code = ?", id)).toBe(1);
  });

  it("logs a 500's cause with its stack (wrangler prints a bare Error as just its message)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const cause = new Error("SQLITE_BUSY: database is locked");
    const broken = {
      ...env,
      DB: {
        prepare: () => {
          throw new Error("D1_ERROR: Failed to get session commit token", { cause });
        },
        withSession(): unknown {
          return { prepare: (this as unknown as D1Database).prepare, getBookmark: () => null };
        },
      } as unknown as D1Database,
    };
    const res = await get("/api/me", newToken(), freshIp(), broken);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong." });
    const line = log.mock.calls.map((args) => args.map(String).join(" ")).find((l) => l.startsWith("500 GET /api/me"));
    expect(line).toContain("D1_ERROR: Failed to get session commit token");
    expect(line).toMatch(/\n\s+at /); // the stack, not just the message
    expect(line).toContain("Caused by: Error: SQLITE_BUSY: database is locked");
  });

  it("names a 500 by its route's pattern, so a friend code in the path never reaches the logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      ...env,
      DB: {
        prepare: () => {
          throw new Error("D1_ERROR: no such table");
        },
        withSession(): unknown {
          return { prepare: (this as unknown as D1Database).prepare, getBookmark: () => null };
        },
      } as unknown as D1Database,
    };
    const res = await get("/api/players/QWERTY", newToken(), freshIp(), broken);
    expect(res.status).toBe(500);
    const lines = log.mock.calls.map((args) => args.map(String).join(" "));
    expect(lines).toEqual([expect.stringMatching(/^500 GET \/api\/players\/:code\S*: /)]);
    expect(lines.join("\n")).not.toContain("QWERTY");
  });

  it("names a 500 thrown before the route's handler by the pattern of the middleware that threw", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const noSession = { ...env, DB: { withSession: () => { throw new Error("D1_ERROR: no session"); } } as unknown as D1Database };
    const res = await get("/api/players/QWERTY", newToken(), freshIp(), noSession);
    expect(res.status).toBe(500);
    const lines = log.mock.calls.map((args) => args.map(String).join(" "));
    expect(lines).toEqual([expect.stringMatching(/^500 GET \/\*: /)]);
  });
});
