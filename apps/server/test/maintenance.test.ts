import { AVATARS } from "@initle/core";
// The maintenance switch (#93): MAINTENANCE=writes pauses database writes; reads go on.
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { BACK_SOON } from "../src/platform/maintenance";
import { newAccountGate } from "../src/platform/rate-limits";
import { readPlayerToken } from "../src/players/player-token";
import { ensurePlayer } from "../src/players/players";
import { PLAYER_TOKEN_SECRET, count, db, makePlayer, newToken } from "./helpers";

const paused = { ...env, MAINTENANCE: "writes" } as unknown as Env;

let n = 0;
async function call(path: string, init: { method?: string; token?: string; body?: unknown; env?: Env } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.93.0.${++n}` };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`https://initle.test${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }),
    init.env ?? paused,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { status: res.status, retry: res.headers.get("retry-after"), body: (await res.json()) as any };
}

describe("MAINTENANCE=writes", () => {
  it("answers every write with 503 'back in a minute'", async () => {
    const { token } = await makePlayer();
    for (const [method, path, body] of [
      ["POST", "/api/me", { name: "Renamed", avatar: AVATARS[0] }],
      ["POST", "/api/friends", { code: "ABCDEF" }],
      ["DELETE", "/api/friends/ABCDEF", undefined],
      ["POST", "/api/rooms", {}],
      ["POST", "/api/push", {}],
      ["POST", "/api/auth/signout", {}],
    ] as const) {
      expect(await call(path, { method, token, body }), `${method} ${path}`).toEqual({ status: 503, retry: "60", body: { error: BACK_SOON } });
    }
  });

  it("keeps reads working, and makes no new players", async () => {
    const { token, player } = await makePlayer("Known");
    expect((await call("/api/me", { token })).body).toMatchObject({ id: player.friend_code, name: "Known" });
    expect((await call("/api/leaderboard", { token })).status).toBe(200);

    const fresh = newToken();
    const players = await count("players");
    // A new visitor plays on as a guest: no player is made by any of these.
    expect(await call("/api/me", { token: fresh })).toMatchObject({ status: 200, body: null });
    expect((await call("/api/leaderboard", { token: fresh })).status).toBe(200);
    expect(await count("players")).toBe(players);
  });

  it("doesn't touch last seen on GET /api/me", async () => {
    const { token, player } = await makePlayer();
    await db.prepare("UPDATE players SET last_seen_at = 1 WHERE id = ?").bind(player.id).run();
    await call("/api/me", { token });
    expect(await count("players", "id = ? AND last_seen_at = 1", player.id)).toBe(1);
  });

  it("finds existing players but makes no player for a new visitor (the new-player gate)", async () => {
    const { token, player } = await makePlayer();
    const gate = newAccountGate(paused, "10.93.1.1");
    expect((await ensurePlayer(db, await readPlayerToken(PLAYER_TOKEN_SECRET, token), gate))?.id).toBe(player.id);
    const players = await count("players");
    expect(await ensurePlayer(db, await readPlayerToken(PLAYER_TOKEN_SECRET, newToken()), gate)).toBeNull();
    expect(await count("players")).toBe(players);
  });

  it("is off when empty (the default)", async () => {
    const fresh = newToken();
    const res = await call("/api/me", { method: "POST", token: fresh, body: { name: "Open", avatar: AVATARS[0] }, env: { ...env, MAINTENANCE: "" } as unknown as Env });
    expect(res).toMatchObject({ status: 200, body: { name: "Open" } });
  });
});
