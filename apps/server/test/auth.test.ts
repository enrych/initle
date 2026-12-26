import { b64url, dateDay, emojiAvatar, fromB64url, PAGE_HOST_HEADER, PAGE_PROTO_HEADER, signJson, TOKEN_HEADER } from "@initle/core";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { googleCallback, googleStart } from "../src/auth/google";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { auth } from "../src/auth/routes";
import { confirmSignIn, linkedProviders, linkTokenHash, pageOrigin, signInWith, signOut } from "../src/auth/sign-in";
import { MAX_FRIENDS, addFriend } from "../src/players/friends";
import { findPlayer } from "../src/players/player-repo";
import { count, countingDb, db, makePlayer, newToken, setStreak } from "./helpers";

const hasPlayer = async (id: number) => (await count("players", "id = ?", id)) === 1;
const friendIds = async (id: number) =>
  (await db.prepare("SELECT friend_id FROM friends WHERE player_id = ? ORDER BY created_at, friend_id").bind(id).all<{ friend_id: number }>()).results.map((r) => r.friend_id);
const streakOf = (id: number) => db.prepare("SELECT cur_streak c, best_streak b, last_played_date d FROM players WHERE id = ?").bind(id).first();

/** `n` new players made `playerId`'s friends (both ways), the first `n` minutes after `from` ms. */
async function befriendNew(playerId: number, n: number, from: number) {
  for (let i = 0; i < n; i++) {
    const { player } = await makePlayer(`Friend ${i}`);
    const at = from + i * 60_000;
    await db.batch([
      db.prepare("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(playerId, player.id, at),
      db.prepare("INSERT INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)").bind(player.id, playerId, at),
    ]);
  }
}
/** A guest with progress signs into the account `subject` and says yes to the merge. */
async function signInAndConfirm(subject: string, guest: { hash: string; player: { id: number } }) {
  const asked = await signInWith(db, "google", subject, guest.hash);
  expect(asked).toEqual({ result: "confirm", guestId: guest.player.id });
  return confirmSignIn(db, "google", subject, guest.hash, guest.player.id);
}
const tokenOwner = async (hash: string) => (await db.prepare("SELECT player_id FROM devices WHERE token_hash = ?").bind(hash).first<{ player_id: number }>())?.player_id;

describe("signInWith", () => {
  it("saves a new sign-in to the player this device already has", async () => {
    const a = await makePlayer("A");
    expect(await signInWith(db, "google", "sub-1", a.hash)).toEqual({ result: "ok", merge: null });
    expect(await linkedProviders(db, a.player)).toEqual(["google"]);
  });

  it("fails for a device with no player (and saves nothing)", async () => {
    expect((await signInWith(db, "google", "sub-x", "f".repeat(64))).result).toBe("failed");
    expect(await count("identities", "subject = 'sub-x'")).toBe(0);
  });

  it("a new device joins the existing account; its unused guest row is removed and merged", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-2", home.hash);
    const phone = await makePlayer("Phone guest");

    const res = await signInWith(db, "google", "sub-2", phone.hash);
    expect(res).toEqual({ result: "ok", merge: { from: phone.player.account_id, into: home.player.account_id } });
    expect(await tokenOwner(phone.hash)).toBe(home.player.id);
    expect(await tokenOwner(home.hash)).toBe(home.player.id);
    expect(await hasPlayer(phone.player.id)).toBe(false);
    expect((await findPlayer(db, phone.token))?.id).toBe(home.player.id);
  });

  it("carries the guest's friends into the account: duplicates and the account itself dropped, both directions kept", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-6", home.hash);
    const guest = await makePlayer("Guest");
    const pal = await makePlayer("Pal");
    const shared = await makePlayer("Shared");
    await addFriend(db, guest.player, pal.player.friend_code);
    await addFriend(db, guest.player, shared.player.friend_code);
    await addFriend(db, guest.player, home.player.friend_code);
    await addFriend(db, home.player, shared.player.friend_code);

    expect(await signInAndConfirm("sub-6", guest)).toEqual({ result: "ok", merge: { from: guest.player.account_id, into: home.player.account_id } });

    expect(new Set(await friendIds(home.player.id))).toEqual(new Set([pal.player.id, shared.player.id]));
    expect(await friendIds(pal.player.id)).toEqual([home.player.id]);
    expect(await friendIds(shared.player.id)).toEqual([home.player.id]);
    expect(await hasPlayer(guest.player.id)).toBe(false);
  });

  it("carries friends only up to the friend cap, the guest's oldest first", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-7", home.hash);
    await befriendNew(home.player.id, MAX_FRIENDS - 1, 1);
    const guest = await makePlayer("Guest");
    await befriendNew(guest.player.id, 2, 2);
    const [oldest] = await friendIds(guest.player.id);

    await signInAndConfirm("sub-7", guest);

    expect(await count("friends", "player_id = ?", home.player.id)).toBe(MAX_FRIENDS);
    expect(await count("friends", "player_id = ? AND friend_id = ?", home.player.id, oldest)).toBe(1);
  });

  it("keeps the account's own streak and deletes the guest's other data: its streak, push and invites (foreign keys cascade)", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-8", home.hash);
    const guest = await makePlayer("Guest");
    const pal = await makePlayer("Pal");
    const day = dateDay("2026-12-10");
    await setStreak(home.player.id, 1, 4, day);
    await setStreak(guest.player.id, 2, 2, day + 1);
    await db.prepare("INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, updated_at) VALUES ('https://fcm.googleapis.com/x8', ?, 'k', 'a', 1)").bind(guest.player.id).run();
    await db.prepare("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, created_at) VALUES ('0123456789abcdef0808', 'BCDF', ?, ?, 1)").bind(pal.player.id, guest.player.id).run();

    await signInAndConfirm("sub-8", guest);

    expect(await streakOf(home.player.id)).toEqual({ c: 1, b: 4, d: "2026-12-10" });
    for (const [table, col] of [["push_subscriptions", "player_id"], ["room_invites", "invitee_id"]]) {
      expect(await count(table!, `${col} = ?`, guest.player.id)).toBe(0);
      expect(await count(table!, `${col} = ?`, home.player.id)).toBe(0);
    }
  });

  it("signs a device into an existing account in 3 D1 trips, merge included", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-12", home.hash);
    const guest = await makePlayer("Guest");
    const { db: counted, trips } = countingDb(db);
    expect(await signInWith(counted, "google", "sub-12", guest.hash)).toMatchObject({ result: "ok", merge: { from: guest.player.account_id } });
    expect(trips.n).toBe(3);
  });

  it("keeps the old guest when it is still used: another device or its own sign-in", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-3", home.hash);

    // Guest with a second device.
    const guest = await makePlayer("Guest");
    const second = newToken();
    await db.prepare("INSERT INTO devices (token_hash, player_id, created_at) VALUES (?, ?, 0)").bind(second, guest.player.id).run();
    expect(await signInWith(db, "google", "sub-3", guest.hash)).toEqual({ result: "ok", merge: null });
    expect(await hasPlayer(guest.player.id)).toBe(true);
    expect(await tokenOwner(second)).toBe(guest.player.id);
    expect(await count("friends", "player_id = ?", home.player.id)).toBe(0);

    // Guest with its own saved sign-in.
    const other = await makePlayer("Other");
    await signInWith(db, "google", "sub-4", other.hash);
    expect(await signInWith(db, "google", "sub-3", other.hash)).toEqual({ result: "ok", merge: null });
    expect(await hasPlayer(other.player.id)).toBe(true);
    expect(await linkedProviders(db, other.player)).toEqual(["google"]);
  });

  it("signing in as the player you already are changes nothing", async () => {
    const a = await makePlayer("A");
    await signInWith(db, "google", "sub-5", a.hash);
    expect(await signInWith(db, "google", "sub-5", a.hash)).toEqual({ result: "ok", merge: null });
    expect(await hasPlayer(a.player.id)).toBe(true);
  });
});

describe("saveIdentityProfile", () => {
  const ADA = { email: "ada@example.com", name: "Ada Lovelace", pictureUrl: "https://lh3.googleusercontent.com/a/ada" };
  const profileOf = (subject: string) => db.prepare("SELECT email, name, picture_url FROM identities WHERE provider = 'google' AND subject = ?").bind(subject).first();

  it("stores the name, email and photo URL on the saved sign-in", async () => {
    const a = await makePlayer("A");
    await signInWith(db, "google", "sub-p1", a.hash);
    await saveIdentityProfile(db, "google", "sub-p1", ADA);
    expect(await profileOf("sub-p1")).toEqual({ email: ADA.email, name: ADA.name, picture_url: ADA.pictureUrl });
  });

  it("fills in a sign-in saved before profiles were kept, and refreshes it, cleared parts included, on every sign-in", async () => {
    const a = await makePlayer("A");
    await db.prepare("INSERT INTO identities (provider, subject, player_id, created_at) VALUES ('google', 'sub-p2', ?, 1)").bind(a.player.id).run();
    expect(await profileOf("sub-p2")).toEqual({ email: null, name: null, picture_url: null });
    await saveIdentityProfile(db, "google", "sub-p2", ADA);
    expect(await profileOf("sub-p2")).toEqual({ email: ADA.email, name: ADA.name, picture_url: ADA.pictureUrl });
    await saveIdentityProfile(db, "google", "sub-p2", { email: "ada@new.example", name: "Ada King", pictureUrl: null });
    expect(await profileOf("sub-p2")).toEqual({ email: "ada@new.example", name: "Ada King", picture_url: null });
  });

  it("touches no other sign-in", async () => {
    const a = await makePlayer("A");
    await signInWith(db, "google", "sub-p3", a.hash);
    await saveIdentityProfile(db, "google", "sub-p4", ADA);
    expect(await profileOf("sub-p3")).toEqual({ email: null, name: null, picture_url: null });
    expect(await count("identities", "subject = 'sub-p4'")).toBe(0);
  });
});

describe("linkTokenHash", () => {
  it("a brand new token just gets linked, with no merge", async () => {
    const a = await makePlayer("A");
    expect(await linkTokenHash(db, "e".repeat(64), a.player.id)).toBeNull();
    expect(await tokenOwner("e".repeat(64))).toBe(a.player.id);
  });
});

describe("signOut", () => {
  it("removes only this device; the player stays", async () => {
    const a = await makePlayer("A");
    await signOut(db, a.token);
    expect(await tokenOwner(a.hash)).toBeUndefined();
    expect(await hasPlayer(a.player.id)).toBe(true);
  });
});

describe("Google sign-in state (signed cookie, #93)", () => {
  const SECRET = "test-progress-secret";
  const genv = { ...env, PROGRESS_SECRET: SECRET, GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_URL: "http://127.0.0.1:9/never" } as Env;
  const page = () => new Request("http://localhost:8787/api/auth/google/start", { method: "POST", headers: { [PAGE_HOST_HEADER]: "localhost:8787", [PAGE_PROTO_HEADER]: "http:" } });
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  /** The browser coming back from Google: the outcome the app is shown, and the cookie it's told to set. */
  async function back(params: Record<string, string>, cookie: string | null, e: Env = genv) {
    const url = new URL(`http://localhost:8787/api/auth/google/callback?${new URLSearchParams(params)}`);
    const res = await googleCallback(e, new Request(url, { headers: cookie ? { cookie } : {} }), url, ctx);
    return { result: new URL(res.headers.get("location")!).searchParams.get("google"), setCookie: res.headers.get("set-cookie") };
  }
  async function started() {
    const { url, cookie } = await googleStart(genv, page(), newToken(), SECRET);
    return { state: new URL(url).searchParams.get("state")!, cookie: cookie.split(";")[0]!, header: cookie };
  }

  it("lives in an HttpOnly cookie for 5 minutes, not in the database; Google gets only the nonce", async () => {

    const s = await started();
    expect(s.state).toMatch(/^[0-9a-f]{32}$/);
    expect(s.header).toMatch(/^initle_g=[\w-]+\.[\w-]+; Path=\/; Max-Age=300; HttpOnly; SameSite=Lax$/);

    // Passes every check (cancelled at Google is the outcome checked after the state), and the cookie is cleared.
    expect(await back({ state: s.state, error: "access_denied" }, s.cookie)).toEqual({ result: "denied", setCookie: expect.stringMatching(/^initle_g=; .*Max-Age=0/) });
  });

  it("works once; a return without the cookie (another browser) gets nothing and can't spoil it", async () => {
    const s = await started();
    expect((await back({ state: s.state, error: "access_denied" }, s.cookie)).result).toBe("denied");
    expect((await back({ state: s.state, error: "access_denied" }, s.cookie)).result).toBe("expired");
    const t = await started();
    expect((await back({ state: t.state, error: "access_denied" }, null)).result).toBe("expired");
    expect((await back({ state: t.state, error: "access_denied" }, t.cookie)).result).toBe("denied");
  });

  it("over https is only the __Host- cookie, Secure, HttpOnly and SameSite=Lax", async () => {
    const https = new Request("https://initle.enry.ch/api/auth/google/start", { method: "POST", headers: { origin: "https://initle.enry.ch" } });
    const { url, cookie } = await googleStart(genv, https, newToken(), SECRET);
    expect(cookie).toMatch(/^__Host-initle_g=[\w-]+\.[\w-]+; Path=\/; Max-Age=300; HttpOnly; SameSite=Lax; Secure$/);
    const state = new URL(url).searchParams.get("state")!;
    const value = cookie.split(";")[0]!.slice("__Host-initle_g=".length);
    expect((await back({ state, error: "x" }, `initle_g=${value}`)).result).toBe("expired");
    expect((await back({ state, error: "x" }, `__Host-initle_g=${value}`)).result).toBe("denied");
  });

  it("is refused when forged, edited, for another state, signed with another secret or for another purpose, or expired", async () => {
    const s = await started();
    const [body, mac] = s.cookie.slice("initle_g=".length).split(".");
    const edited = JSON.parse(new TextDecoder().decode(fromB64url(body!)));
    edited.h = "f".repeat(64);
    expect((await back({ state: s.state, error: "x" }, `initle_g=${b64url(new TextEncoder().encode(JSON.stringify(edited)))}.${mac}`)).result).toBe("expired");
    const other = await started();
    expect((await back({ state: other.state, error: "x" }, s.cookie)).result).toBe("expired");
    const third = await started();
    const foreign = await signJson("another-secret", { ...edited, n: third.state }, "google-state");
    expect((await back({ state: third.state, error: "x" }, `initle_g=${foreign}`)).result).toBe("expired");
    const fourth = await started();
    const old = await signJson(SECRET, { ...edited, n: fourth.state, e: Date.now() - 1 }, "google-state");
    expect((await back({ state: fourth.state, error: "x" }, `initle_g=${old}`)).result).toBe("expired");
    // Signed for another purpose (progress): never a sign-in state.
    const fifth = await started();
    const progressStyle = await signJson(SECRET, { ...edited, n: fifth.state }, "progress");
    expect((await back({ state: fifth.state, error: "x" }, `initle_g=${progressStyle}`)).result).toBe("expired");
  });

  it("signs nobody in while writes are paused", async () => {
    const s = await started();
    expect((await back({ state: s.state, code: "sub" }, s.cookie, { ...genv, MAINTENANCE: "writes" } as unknown as Env)).result).toBe("failed");
  });
});

describe("pageOrigin", () => {
  const HOST = "initle.enry.ch";
  const req = (headers: Record<string, string>) => new Request("https://evil.example/x", { headers });
  it("trusts only known hosts", () => {
    expect(pageOrigin(req({ [PAGE_HOST_HEADER]: "localhost:5173", [PAGE_PROTO_HEADER]: "http:" }), HOST)).toBe("http://localhost:5173");
    expect(pageOrigin(req({ origin: "https://initle.enry.ch" }), HOST)).toBe("https://initle.enry.ch");
    expect(pageOrigin(req({ origin: "https://evil.example" }), HOST)).toBe("https://initle.enry.ch");
    expect(pageOrigin(req({ origin: "https://initle.enry.ch" }), "staging.example")).toBe("https://staging.example");
  });
});

describe("merging a guest that has progress waits for the player's yes (#172)", () => {
  const SECRET = "test-progress-secret";
  const genv = { ...env, PROGRESS_SECRET: SECRET, GOOGLE_CLIENT_ID: "test-client", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_URL: "http://google.test/token" } as Env;
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
  const PENDING_COOKIE = /^initle_gp=([\w.-]+);/;
  const GOOGLE_PROFILE = { email: "ada@example.com", email_verified: true, name: "Ada Lovelace", picture: "https://lh3.googleusercontent.com/a/ada" };
  const SAVED_PROFILE = { email: "ada@example.com", name: "Ada Lovelace", picture_url: "https://lh3.googleusercontent.com/a/ada" };
  const profileOf = (subject: string) => db.prepare("SELECT email, name, picture_url FROM identities WHERE provider = 'google' AND subject = ?").bind(subject).first();
  afterEach(() => void vi.restoreAllMocks());

  /** Google answers the code exchange with an ID token for `sub`. */
  function googleSignsInAs(sub: string) {
    const part = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
    const claims = { iss: "https://accounts.google.com", aud: "test-client", sub, exp: Math.floor(Date.now() / 1000) + 600, ...GOOGLE_PROFILE };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id_token: `${part({ alg: "none" })}.${part(claims)}.x` }));
  }

  /** This device goes to Google as `sub` and comes back: the outcome it is shown, and the pending sign-in cookie, if any. */
  async function signInThroughGoogle(token: string, sub: string) {
    googleSignsInAs(sub);
    const page = new Request("http://localhost:8787/api/auth/google/start", { method: "POST", headers: { [PAGE_HOST_HEADER]: "localhost:8787", [PAGE_PROTO_HEADER]: "http:" } });
    const { url, cookie } = await googleStart(genv, page, token, SECRET);
    const back = new URL(`http://localhost:8787/api/auth/google/callback?${new URLSearchParams({ state: new URL(url).searchParams.get("state")!, code: "c" })}`);
    const res = await googleCallback(genv, new Request(back, { headers: { cookie: cookie.split(";")[0]! } }), back, ctx);
    const pending = res.headers.getSetCookie().map((c) => c.match(PENDING_COOKIE)?.[1]).find(Boolean);
    return { result: new URL(res.headers.get("location")!).searchParams.get("google"), pending: pending ? `initle_gp=${pending}` : null };
  }

  const ask = (method: "GET" | "POST", path: string, token: string, cookie: string | null) =>
    auth.request(path, { method, headers: { [TOKEN_HEADER]: token, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: method === "POST" ? "{}" : undefined }, genv, ctx);

  /** An account signed in with `sub`, a guest device with a friend and a streak, and that guest back from Google. */
  async function guestWithProgressBack(sub: string) {
    const home = await makePlayer("Home");
    await signInWith(db, "google", sub, home.hash);
    await setStreak(home.player.id, 3, 5, dateDay("2026-12-24"));
    const guest = await makePlayer("Guest");
    const pal = await makePlayer("Pal");
    await addFriend(db, guest.player, pal.player.friend_code);
    await setStreak(guest.player.id, 2, 2, dateDay("2026-12-10"));
    const back = await signInThroughGoogle(guest.token, sub);
    return { home, guest, pal, ...back };
  }

  it("asks first: the device stays the guest, nothing is saved, and the screen gets the account and the friends that move", async () => {
    const { home, guest, result, pending } = await guestWithProgressBack("sub-30");
    expect(result).toBe("confirm");
    expect(pending).not.toBeNull();
    expect(await tokenOwner(guest.hash)).toBe(guest.player.id);
    expect(await count("identities", "player_id = ?", guest.player.id)).toBe(0);
    expect(await profileOf("sub-30")).toEqual({ email: null, name: null, picture_url: null });

    const res = await ask("GET", "/api/auth/google/pending", guest.token, pending);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ account: { name: "Home", avatar: emojiAvatar(home.player.emoji), streak: expect.any(Number) }, friends: 1 });
  });

  it("a clean guest, or any guest into a new Google account, signs in at once with no question", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-31", home.hash);
    const clean = await makePlayer("Clean");
    expect(await signInThroughGoogle(clean.token, "sub-31")).toEqual({ result: "ok", pending: null });
    expect(await tokenOwner(clean.hash)).toBe(home.player.id);
    expect(await profileOf("sub-31")).toEqual(SAVED_PROFILE);

    const busy = await makePlayer("Busy");
    await setStreak(busy.player.id, 1, 1, dateDay("2026-12-10"));
    expect(await signInThroughGoogle(busy.token, "sub-new-32")).toEqual({ result: "ok", pending: null });
    expect(await linkedProviders(db, busy.player)).toEqual(["google"]);
  });

  it("Merge and sign in: friends move, the guest goes, the device is the account; the cookie is cleared", async () => {
    const { home, guest, pal, pending } = await guestWithProgressBack("sub-33");
    const res = await ask("POST", "/api/auth/google/confirm", guest.token, pending);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/^initle_gp=; .*Max-Age=0/);
    expect(await tokenOwner(guest.hash)).toBe(home.player.id);
    expect(await hasPlayer(guest.player.id)).toBe(false);
    expect(await friendIds(home.player.id)).toEqual([pal.player.id]);
  });

  it("Merge and sign in saves the Google profile the pending sign-in carried; asking and cancelling save none", async () => {
    const asked = await guestWithProgressBack("sub-37");
    expect(await profileOf("sub-37")).toEqual({ email: null, name: null, picture_url: null });
    expect((await ask("POST", "/api/auth/google/cancel", asked.guest.token, asked.pending)).status).toBe(200);
    expect(await profileOf("sub-37")).toEqual({ email: null, name: null, picture_url: null });

    const guest = await makePlayer("Guest again");
    await setStreak(guest.player.id, 1, 1, dateDay("2026-12-10"));
    const back = await signInThroughGoogle(guest.token, "sub-37");
    expect(back.result).toBe("confirm");
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, back.pending)).status).toBe(200);
    expect(await profileOf("sub-37")).toEqual(SAVED_PROFILE);
  });

  it("a profile save that fails ends the sign-in \"failed\" and logs the statement, never the email, name or photo URL (#208)", async () => {
    const guest = await makePlayer("Guest");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await db.exec("CREATE TRIGGER refuse_profile_save BEFORE UPDATE OF email ON identities BEGIN SELECT RAISE(ABORT, 'profile save refused'); END");
    try {
      expect((await signInThroughGoogle(guest.token, "sub-208")).result).toBe("failed");
    } finally {
      await db.exec("DROP TRIGGER refuse_profile_save");
    }

    const text = logged.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
    for (const part of Object.values(SAVED_PROFILE)) expect(text).not.toContain(part);
    expect(text).toContain('update "identities" set "email" = ?');
    expect(text).toContain("profile save refused");
  });

  it("a replayed confirmation is refused and changes nothing", async () => {
    const { home, guest, pending } = await guestWithProgressBack("sub-34");
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, pending)).status).toBe(200);
    const again = await makePlayer("Same device, new guest");
    await db.prepare("UPDATE devices SET player_id = ? WHERE token_hash = ?").bind(again.player.id, guest.hash).run();
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, pending)).status).toBe(410);
    expect(await tokenOwner(guest.hash)).toBe(again.player.id);
    expect(await count("friends", "player_id = ?", home.player.id)).toBe(1);
  });

  it("Cancel: the device stays the guest with everything it had, the sign-in isn't saved, and the confirmation is dead", async () => {
    const { guest, pending } = await guestWithProgressBack("sub-35");
    const res = await ask("POST", "/api/auth/google/cancel", guest.token, pending);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/^initle_gp=; .*Max-Age=0/);
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, pending)).status).toBe(410);
    expect(await tokenOwner(guest.hash)).toBe(guest.player.id);
    expect(await count("friends", "player_id = ?", guest.player.id)).toBe(1);
    expect(await streakOf(guest.player.id)).toEqual({ c: 2, b: 2, d: "2026-12-10" });
    expect(await linkedProviders(db, guest.player)).toEqual([]);
  });

  it("is refused when expired, edited, or sent by another device", async () => {
    const { guest, pending } = await guestWithProgressBack("sub-36");
    const [body] = pending!.slice("initle_gp=".length).split(".");
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(body!)));
    const expired = await signJson(SECRET, { ...claims, e: Date.now() - 1 }, "google-pending");
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, `initle_gp=${expired}`)).status).toBe(410);
    const edited = `${b64url(new TextEncoder().encode(JSON.stringify({ ...claims, s: "sub-other" })))}.${pending!.split(".")[1]}`;
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, `initle_gp=${edited}`)).status).toBe(410);
    const other = await makePlayer("Other device");
    expect((await ask("POST", "/api/auth/google/confirm", other.token, pending)).status).toBe(410);
    expect((await ask("GET", "/api/auth/google/pending", other.token, pending)).status).toBe(410);
    expect(await tokenOwner(guest.hash)).toBe(guest.player.id);
    // Still good for its own device.
    expect((await ask("POST", "/api/auth/google/confirm", guest.token, pending)).status).toBe(200);
  });
});
