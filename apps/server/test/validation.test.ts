// Every request body is checked against a strict schema at the route: known fields only, bounded, avatars from the set.
import { AVATARS, sha256Hex } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { count, db, makePlayer, newToken } from "./helpers";

const testEnv = { ...env, PROGRESS_SECRET: "test-progress-secret" } as Env;
let n = 0;
async function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.152.0.${++n}` };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { method: init.method ?? "POST", headers, body }), testEnv, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
}

describe("request bodies", () => {
  it("POST /api/me: an avatar from the set, a bounded name, no other fields", async () => {
    const token = newToken();
    expect(await call("/api/me", { token, body: { name: "Ann", avatar: "not-an-avatar" } })).toEqual({ status: 400, body: { error: "Pick an avatar." } });
    expect(await call("/api/me", { token, body: { name: "x".repeat(200), avatar: AVATARS[0] } })).toEqual({ status: 400, body: { error: "Pick a name." } });
    expect(await call("/api/me", { token, body: { name: "Ann", avatar: AVATARS[0], admin: true } })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await call("/api/me", { token, body: { name: "Ann", avatar: AVATARS[0], hidden: "yes" } })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await count("devices", "token_hash = ?", await sha256Hex(token))).toBe(0);
    const ok = await call("/api/me", { token, body: { name: "Ann", avatar: AVATARS[1], hidden: true, reminders: false } });
    expect(ok).toMatchObject({ status: 200, body: { name: "Ann", avatar: AVATARS[1], hidden: true, reminders: false } });
  });

  it("friends, push and sign-out take only their own fields", async () => {
    const { player, token } = await makePlayer("Validator");
    await db.prepare("INSERT INTO identities (provider, subject, player_id, created_at) VALUES ('google', ?, ?, 1)").bind(`validator-${n}`, player.id).run();
    const friend = await makePlayer("Friendly");
    expect(await call("/api/friends", { token, body: { code: friend.player.friend_code, note: "hi" } })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect((await call("/api/friends", { token, body: { code: friend.player.friend_code.toLowerCase() } })).status).toBe(200);

    const sub = { endpoint: `https://fcm.googleapis.com/fcm/send/valid-${n}`, expirationTime: null, keys: { p256dh: "B" + "A".repeat(86), auth: "A".repeat(22) } };
    expect((await call("/api/push", { token, body: sub })).body).toEqual({ ok: true });
    expect(await call("/api/push", { token, body: { ...sub, extra: 1 } })).toEqual({ status: 400, body: { error: "Bad push subscription." } });
    expect(await call("/api/push", { method: "DELETE", token, body: { endpoint: sub.endpoint, extra: 1 } })).toEqual({ status: 400, body: { error: "Missing endpoint." } });
    expect(await call("/api/auth/signout", { token, body: { endpoint: 5 } })).toEqual({ status: 400, body: { error: "Bad request." } });
  });

  it("rooms and invites: a list of friend codes, nothing else", async () => {
    const { token } = await makePlayer("Roomy");
    expect((await call("/api/rooms", { token })).status).toBe(200);
    expect(await call("/api/rooms", { token, body: { invite: [], mode: "race" } })).toEqual({ status: 400, body: { error: "Bad request." } });
    expect(await call("/api/rooms", { token, body: { invite: ["NOTACODE!"] } })).toEqual({ status: 400, body: { error: "Pick up to 9 friends." } });
    expect(await call("/api/rooms/BCDF/invites", { token, body: { friends: [], extra: 1 } })).toEqual({ status: 400, body: { error: "Bad request." } });
  });

  it("Daily and Solo: unknown fields are refused, the ones clients from before signed progress sent included", async () => {
    const { token } = await makePlayer("Player");
    expect(await call("/api/daily/guess", { token, body: { day: 1, guess: "abc", cheat: true } })).toEqual({ status: 400, body: { error: "Bad guess." } });
    expect(await call("/api/daily/guess", { token, body: { day: 1, guess: "abc", locked: [0], stage: 3 } })).toEqual({ status: 400, body: { error: "Bad guess." } });
    expect(await call("/api/solo/next", { token, body: { packs: ["idioms"], extra: 1 } })).toEqual({ status: 400, body: { error: "Pick at least one pack." } });
    expect(await call("/api/solo/guess", { token, body: { id: "idioms-1", guess: "a", extra: 1 } })).toEqual({ status: 400, body: { error: "Bad guess." } });
    expect(await call("/api/solo/giveup", { token, body: { id: "idioms-1", extra: 1 } })).toEqual({ status: 400, body: { error: "Bad request." } });
  });
});
