import { b64url, fromB64url, PAGE_HOST_HEADER, PAGE_PROTO_HEADER, signJson } from "@initle/core";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { googleCallback, googleStart } from "../src/auth/google";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { linkedProviders, linkTokenHash, pageOrigin, signInWith, signOut } from "../src/auth/sign-in";
import { addFriend } from "../src/players/friends";
import { findPlayer } from "../src/players/player-repo";
import { count, db, makePlayer, newToken, putResult } from "./helpers";

const hasPlayer = async (id: number) => (await count("players", "id = ?", id)) === 1;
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

  it("removing the guest also removes its friends, results, push and invites (foreign keys cascade, #94)", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-6", home.hash);
    const guest = await makePlayer("Guest");
    const pal = await makePlayer("Pal");
    await addFriend(db, guest.player, pal.player.friend_code);
    await putResult(guest.player.id, 10, { guesses: 1, solved: true });
    await db.prepare("INSERT INTO push_subscriptions (endpoint, player_id, p256dh, auth, updated_at) VALUES ('https://fcm.googleapis.com/x6', ?, 'k', 'a', 1)").bind(guest.player.id).run();
    await db.prepare("INSERT INTO room_invites (id, room_code, inviter_id, invitee_id, created_at) VALUES ('0123456789abcdef0606', 'BCDF', ?, ?, 1)").bind(pal.player.id, guest.player.id).run();
    expect((await signInWith(db, "google", "sub-6", guest.hash)).merge).not.toBeNull();
    for (const [table, col] of [["friends", "player_id"], ["friends", "friend_id"], ["daily_results", "player_id"], ["push_subscriptions", "player_id"], ["room_invites", "invitee_id"]])
      expect(await count(table!, `${col} = ?`, guest.player.id)).toBe(0);
    expect(await count("friends", "player_id = ?", pal.player.id)).toBe(0);
  });

  it("keeps the old guest when it is still used: another device or its own sign-in", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-3", home.hash);

    // Guest with a second device.
    const guest = await makePlayer("Guest");
    const second = newToken();
    await db.prepare("INSERT INTO devices (token_hash, player_id, created_at) VALUES (?, ?, 0)").bind(second, guest.player.id).run();
    expect((await signInWith(db, "google", "sub-3", guest.hash)).merge).toBeNull();
    expect(await hasPlayer(guest.player.id)).toBe(true);
    expect(await tokenOwner(second)).toBe(guest.player.id);

    // Guest with its own saved sign-in.
    const other = await makePlayer("Other");
    await signInWith(db, "google", "sub-4", other.hash);
    expect((await signInWith(db, "google", "sub-3", other.hash)).merge).toBeNull();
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
