import { AVATARS, sha256Hex } from "@initle/core";
// The maintenance switch (#93): MAINTENANCE=writes pauses database writes; reads and Solo go on.
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { BACK_SOON } from "../src/platform/maintenance";
import { newAccountGate } from "../src/platform/rate-limits";
import { ensurePlayer } from "../src/players/players";
import { count, db, makePlayer, newToken } from "./helpers";

const paused = { ...env, MAINTENANCE: "writes", PROGRESS_SECRET: "test-progress-secret" } as unknown as Env;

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
const hasPlayer = async (token: string) => (await count("devices", "token_hash = ?", await sha256Hex(token))) === 1;

describe("MAINTENANCE=writes", () => {
  it("answers every write but Solo with 503 'back in a minute'", async () => {
    const { token } = await makePlayer();
    const day = (await call("/api/daily")).body.day;
    for (const [method, path, body] of [
      ["POST", "/api/daily/guess", { day, guess: "qqq zzz" }],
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

  it("keeps reads and Solo working, and makes no new players", async () => {
    const { token, player } = await makePlayer("Known");
    expect((await call("/api/me", { token })).body).toMatchObject({ id: player.friend_code, name: "Known" });
    expect((await call("/api/daily", { token })).status).toBe(200);
    expect((await call("/api/leaderboard", { token })).status).toBe(200);

    const fresh = newToken();
    // A new visitor plays on as a guest: no player is made by any of these.
    expect(await call("/api/me", { token: fresh })).toMatchObject({ status: 200, body: null });
    const daily = await call("/api/daily", { token: fresh });
    expect(daily.status).toBe(200);
    expect(daily.body.game).toBeUndefined();
    const next = await call("/api/solo/next", { method: "POST", token: fresh, body: { packs: ["idioms"], exclude: [] } });
    expect(next.status).toBe(200);
    expect((await call("/api/solo/guess", { method: "POST", token: fresh, body: { id: next.body.id, guess: "qqq zzz" } })).status).toBe(200);
    expect(await hasPlayer(fresh)).toBe(false);
    // A known player plays Solo on too, without its place being kept (#103).
    expect((await call("/api/solo/next", { method: "POST", token, body: { packs: ["idioms"] } })).status).toBe(200);
    expect(await count("solo_progress", "player_id = ?", player.id)).toBe(0);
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
    expect((await ensurePlayer(db, token, gate))?.id).toBe(player.id);
    const fresh = newToken();
    expect(await ensurePlayer(db, fresh, gate)).toBeNull();
    expect(await hasPlayer(fresh)).toBe(false);
  });

  it("is off when empty (the default)", async () => {
    const fresh = newToken();
    const res = await call("/api/me", { method: "POST", token: fresh, body: { name: "Open", avatar: AVATARS[0] }, env: { ...env, MAINTENANCE: "" } as unknown as Env });
    expect(res).toMatchObject({ status: 200, body: { name: "Open" } });
  });
});
