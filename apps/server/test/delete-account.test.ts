// Deleting an account (#105): one statement removes the player, and the foreign keys remove everything else.
import { dayNumber, sha256Hex } from "@initle/core";
import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { signInWith } from "../src/auth/sign-in";
import { friendsBoard, globalBoard } from "../src/daily/boards";
import { BACK_SOON } from "../src/platform/maintenance";
import { addFriend } from "../src/players/friends";
import type { Player } from "../src/players/player";
import { findPlayerByToken } from "../src/players/player-repo";
import { readPlayerToken } from "../src/players/player-token";
import { deleteAccount } from "../src/players/players";
import { PLAYER_TOKEN_SECRET, addName, count, db, makePlayer, newToken, setStreak } from "./helpers";

const playerOfToken = async (token: string) => findPlayerByToken(db, await readPlayerToken(PLAYER_TOKEN_SECRET, token));

let n = 0;
async function call(path: string, init: { method?: string; token?: string; env?: Env } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.105.0.${++n}` };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { method: init.method ?? "GET", headers }), init.env ?? env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, body: (await res.json()) as any };
}

/** Every row anywhere that belongs to player `id`. */
async function rowsOf(id: number) {
  return {
    players: await count("players", "id = ?", id),
    devices: await count("devices", "player_id = ?", id),
    identities: await count("identities", "player_id = ?", id),
    friends: await count("friends", "player_id = ?1 OR friend_id = ?1", id),
    daily_results: await count("daily_results", "player_id = ?", id),
    daily_games: await count("daily_games", "player_id = ?", id),
    daily_finds: await count("daily_finds", "player_id = ?", id),
    push_subscriptions: await count("push_subscriptions", "player_id = ?", id),
    room_invites: await count("room_invites", "inviter_id = ?1 OR invitee_id = ?1", id),
    solo_progress: await count("solo_progress", "player_id = ?", id),
  };
}

/**
 * A player with something in every table: a device from before signed tokens, a sign-in with its Google profile, a friend, push, invites both
 * ways, a Daily game with a name found, and what the game before 2.0 kept (a Daily game, Solo progress), which stays in D1 until those tables are dropped.
 */
async function fullPlayer(pal: Player) {
  const me = await makePlayer("Leaving");
  const second = newToken();
  await db.prepare("INSERT INTO devices (token_hash, player_id, created_at) VALUES (?, ?, 0)").bind(await sha256Hex(second), me.player.id).run();
  await signInWith(db, "google", `sub-${me.player.account_id}`, me.player.account_id);
  await saveIdentityProfile(db, "google", `sub-${me.player.account_id}`, { email: "leaving@example.com", name: "Leaving Player", pictureUrl: "https://lh3.googleusercontent.com/a/leaving" });
  await addFriend(db, me.player, pal.friend_code);
  await setStreak(me.player.id, 3, 3, 300);
  const now = Date.now();
  const nameId = await addName(5_000_000_000 + me.player.id, "Ada Byron", 1);
  await db.batch([
    db.prepare("INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, updated_at) VALUES (?, ?, 'k', 'a', ?)").bind(`https://push.example/${me.player.account_id}`, me.player.id, now),
    db.prepare("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, created_at) VALUES (?, 'ABCD', ?, ?, ?)").bind(crypto.randomUUID(), me.player.id, pal.id, now),
    db.prepare("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, created_at) VALUES (?, 'ABCD', ?, ?, ?)").bind(crypto.randomUUID(), pal.id, me.player.id, now),
    db.prepare("INSERT INTO daily_results (player_id, puzzle_id, daily_date, started_at, solved_at) SELECT ?, id, '2027-08-27', 1, 2 FROM puzzles LIMIT 1").bind(me.player.id),
    db.prepare("INSERT INTO dailies (daily_date, initials) VALUES ('2027-08-27', 'AB') ON CONFLICT DO NOTHING"),
    db.prepare("INSERT INTO daily_games (player_id, daily_date, started_at, ended_at, names_found) VALUES (?, '2027-08-27', 1, 2, 1)").bind(me.player.id),
    db.prepare("INSERT INTO daily_finds (player_id, daily_date, name_id, found_at) VALUES (?, '2027-08-27', ?, 2)").bind(me.player.id, nameId),
    db.prepare("INSERT INTO solo_progress (player_id, pack_id, cycle, cycle_size, position, played, updated_at) SELECT ?, id, 0, 1, 0, 0, ? FROM packs LIMIT 1").bind(me.player.id, now),
  ]);
  const rows = await rowsOf(me.player.id);
  for (const [table, k] of Object.entries(rows)) expect(k, table).toBeGreaterThan(0);
  return { ...me, second };
}

describe("deleteAccount", () => {
  it("removes every row of the account, from every table, in one statement", async () => {
    const pal = await makePlayer("Pal");
    const me = await fullPlayer(pal.player);
    expect(await deleteAccount(db, me.player)).toBe(true);
    expect(await rowsOf(me.player.id)).toEqual({ players: 0, devices: 0, identities: 0, friends: 0, daily_results: 0, daily_games: 0, daily_finds: 0, push_subscriptions: 0, room_invites: 0, solo_progress: 0 });
    expect(await count("players", "account_id = ?", me.player.account_id)).toBe(0);
    // Neither device finds it any more.
    expect(await playerOfToken(me.token)).toBeNull();
    expect(await playerOfToken(me.second)).toBeNull();
  });

  it("leaves other players alone, and is gone from friends' boards and the leaderboard", async () => {
    const pal = await makePlayer("Pal");
    const me = await fullPlayer(pal.player);
    const streakDay = Date.parse("2027-08-27T12:00:00Z");
    expect((await friendsBoard(db, pal.player, dayNumber(streakDay), streakDay)).map((r) => r.id)).toContain(me.player.friend_code);
    expect((await globalBoard(db, pal.player, dayNumber(streakDay), streakDay)).streaks.map((r) => r.id)).toContain(me.player.friend_code);
    const palBefore = await rowsOf(pal.player.id);

    await deleteAccount(db, me.player);
    // The boards cache was dropped in this isolate: the next view reads again.
    expect((await friendsBoard(db, pal.player, dayNumber(streakDay), streakDay)).map((r) => r.id)).toEqual([pal.player.friend_code]);
    expect((await globalBoard(db, pal.player, dayNumber(streakDay), streakDay)).streaks.map((r) => r.id)).not.toContain(me.player.friend_code);
    // Pal keeps everything that was only theirs; only rows shared with the deleted player (friendship, invites) go.
    expect(await rowsOf(pal.player.id)).toEqual({ ...palBefore, friends: 0, room_invites: 0 });
    expect((await playerOfToken(pal.token))?.name).toBe("Pal");
  });

  it("is harmless twice", async () => {
    const me = await makePlayer();
    expect(await deleteAccount(db, me.player)).toBe(true);
    expect(await deleteAccount(db, me.player)).toBe(false);
  });
});

describe("DELETE /api/me", () => {
  it("deletes the account and tells the page to forget its token", async () => {
    const pal = await makePlayer("Pal");
    const me = await fullPlayer(pal.player);
    expect(await call("/api/me", { method: "DELETE", token: me.token })).toEqual({ status: 200, body: { ok: true, deleted: true, forgetToken: true } });
    expect((await rowsOf(me.player.id)).players).toBe(0);
    // Again: still fine, and no player is made just to be deleted.
    expect(await call("/api/me", { method: "DELETE", token: me.token })).toEqual({ status: 200, body: { ok: true, deleted: false, forgetToken: true } });
    expect(await count("players", "account_id = ?", me.player.account_id)).toBe(0);
  });

  it("deletes the account of a token from before signed tokens", async () => {
    const pal = await makePlayer("Pal");
    const me = await fullPlayer(pal.player);
    expect(await call("/api/me", { method: "DELETE", token: me.second })).toEqual({ status: 200, body: { ok: true, deleted: true, forgetToken: true } });
    expect(await rowsOf(me.player.id)).toMatchObject({ players: 0, devices: 0 });
  });

  it("needs a token", async () => {
    expect((await call("/api/me", { method: "DELETE" })).status).toBe(401);
  });

  it("is refused while writes are paused", async () => {
    const me = await makePlayer();
    const paused = { ...env, MAINTENANCE: "writes" } as unknown as Env;
    expect(await call("/api/me", { method: "DELETE", token: me.token, env: paused })).toEqual({ status: 503, body: { error: BACK_SOON } });
    expect(await count("players", "id = ?", me.player.id)).toBe(1);
  });
});
