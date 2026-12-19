import { describe, expect, it } from "vitest";
import { linkTokenHash, linkedProviders, pageOrigin, saveChallenge, signInWith, signOut, takeChallenge } from "../src/auth";
import { findPlayer } from "../src/social";
import { count, db, makePlayer, newToken } from "./helpers";

const hasPlayer = async (id: string) => (await count("players", "id = ?", id)) === 1;
const tokenOwner = async (hash: string) => (await db.prepare("SELECT player_id FROM player_tokens WHERE token_hash = ?").bind(hash).first<{ player_id: string }>())?.player_id;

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

  it("keeps the old guest when it is still used: another device or its own sign-in", async () => {
    const home = await makePlayer("Home");
    await signInWith(db, "google", "sub-3", home.hash);

    // Guest with a second device.
    const guest = await makePlayer("Guest");
    const second = newToken();
    await db.prepare("INSERT INTO player_tokens (token_hash, player_id, created_at) VALUES (?, ?, 0)").bind(second, guest.player.id).run();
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

describe("challenges", () => {
  it("work once", async () => {
    const id = await saveChallenge(db, "abc", null);
    expect(await takeChallenge(db, id)).toEqual({ challenge: "abc", player_id: null });
    expect(await takeChallenge(db, id)).toBeNull();
  });

  it("expire", async () => {
    const id = await saveChallenge(db, "old", null);
    await db.prepare("UPDATE auth_challenges SET expires_at = 1 WHERE id = ?").bind(id).run();
    expect(await takeChallenge(db, id)).toBeNull();
  });
});

describe("pageOrigin", () => {
  const HOST = "initle.enry.ch";
  const req = (headers: Record<string, string>) => new Request("https://evil.example/x", { headers });
  it("trusts only known hosts", () => {
    expect(pageOrigin(req({ "x-initle-host": "localhost:5173", "x-initle-proto": "http:" }), HOST)).toBe("http://localhost:5173");
    expect(pageOrigin(req({ origin: "https://initle.enry.ch" }), HOST)).toBe("https://initle.enry.ch");
    expect(pageOrigin(req({ origin: "https://evil.example" }), HOST)).toBe("https://initle.enry.ch");
    expect(pageOrigin(req({ origin: "https://initle.enry.ch" }), "staging.example")).toBe("https://staging.example");
  });
});
