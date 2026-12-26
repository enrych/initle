import { describe, expect, it } from "vitest";
import { CONFIG, emojiAvatar, type Avatar, type RoundsAction } from "../../src";
import { INITIALS, NAMES, RoundsSim, lobby, playing } from "../rounds/harness";

const acct = (x: string) => ({ accountId: `acct-${x}`, friendId: `F${x}` });

describe("taking a seat", () => {
  it("a new seat is stored exactly like this", () => {
    const sim = new RoundsSim();
    sim.t = 7;
    sim.act({ type: "create", code: "BCDF" });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "  Ada  ", avatar: emojiAvatar("🦊"), account: acct("A") });
    expect(JSON.stringify(sim.s.players.p1)).toBe(
      '{"id":"p1","token":"tok-ada-xxxx","name":"Ada","avatar":{"kind":"emoji","emoji":"🦊"},"accountId":"acct-A","friendId":"FA","score":0,"connected":true,"joinedAt":7}',
    );
    expect(sim.s).toMatchObject({ order: ["p1"], hostId: "p1", ownerId: "p1" });
  });

  it("a name that is empty or rude is turned away, and changes nothing", () => {
    const sim = lobby();
    const cases: [string, string][] = [
      ["   ", "Pick a name."],
      ["shit head", "Pick a different name."],
    ];
    for (const [name, message] of cases) {
      const before = sim.s;
      expect(sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name, avatar: emojiAvatar("🦊") }).error).toEqual({ to: "p4", code: "BAD_NAME", message });
      expect(sim.s).toBe(before);
    }
  });

  it("a full room still lets a seated player come back", () => {
    const sim = lobby();
    for (let n = 4; n <= CONFIG.MAX_PLAYERS; n++) sim.act({ type: "join", playerId: `p${n}`, token: `tok-p${n}-xxxx`, name: `Player ${n}`, avatar: emojiAvatar("🦊") });
    sim.act({ type: "leave", playerId: "p4" });
    expect(sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Back", avatar: emojiAvatar("🐼") }).error).toBeUndefined();
    expect(sim.s.players.p4).toMatchObject({ connected: true, name: "Back", avatar: emojiAvatar("🐼") });
  });

  it("a seat's avatar is the one it last joined with, photo or emoji, and every view shows it, the stage screen's too", () => {
    const sim = lobby();
    const photo: Avatar = { kind: "photo", photoUrl: "https://lh3.googleusercontent.com/a/dee=s96-c", emoji: "🐸" };
    const dee = { type: "join", playerId: "p4", token: "tok-dee-xxxx", name: "Dee" } as const;
    sim.act({ ...dee, avatar: photo });
    for (const viewer of ["p1", "p4", null]) expect(sim.view(viewer).players.at(-1)).toMatchObject({ id: "p4", avatar: photo });
    sim.act({ ...dee, avatar: emojiAvatar("🐸") });
    expect(sim.view("p1").players.at(-1)).toMatchObject({ id: "p4", avatar: emojiAvatar("🐸") });
  });

  it("coming back keeps the seat's score, and takes the account the Worker now knows", () => {
    const sim = playing();
    sim.find("p2", NAMES.breakingBad);
    sim.endRound();
    const score = sim.s.players.p2!.score;
    expect(score).toBeGreaterThan(0);
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", avatar: emojiAvatar("🦊"), account: acct("B") });
    expect(sim.s.players.p2).toMatchObject({ score, connected: true, accountId: "acct-B", friendId: "FB" });
  });

  it("a room created for an account has no owner until that account sits, and gives it the lobby's host", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A" });
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: emojiAvatar("🐼") });
    expect(sim.s).toMatchObject({ ownerId: null, hostId: "p2" });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: emojiAvatar("🦊"), account: acct("A") });
    expect(sim.s).toMatchObject({ ownerId: "p1", hostId: "p1" });
  });
});

describe("leaving", () => {
  it("everyone leaving a lobby pauses nothing, and keeps the last host", () => {
    const sim = lobby();
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    expect(sim.s).toMatchObject({ paused: null, deadline: null, hostId: "p3" });
  });
});

describe("kicking", () => {
  it("bans the seat's token and account", () => {
    const sim = lobby();
    sim.act({ type: "join", playerId: "p4", token: "tok-dee-xxxx", name: "Dee", avatar: emojiAvatar("🐸"), account: acct("D") });
    sim.act({ type: "kick", playerId: "p1", target: "p4" });
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    expect(sim.s).toMatchObject({ order: ["p1", "p2"], banned: ["tok-dee-xxxx", "tok-p3-xxxx"], bannedAccounts: ["acct-D"], hostId: "p1" });
  });
});

describe("handing over hosting", () => {
  it("the new host owns the room, with their account; an away player can't be handed it", () => {
    const sim = lobby();
    sim.act({ type: "join", playerId: "p4", token: "tok-dee-xxxx", name: "Dee", avatar: emojiAvatar("🐸"), account: acct("D") });
    sim.act({ type: "host", playerId: "p1", target: "p4" });
    expect(sim.s).toMatchObject({ hostId: "p4", ownerId: "p4", ownerAccountId: "acct-D" });
    sim.act({ type: "host", playerId: "p4", target: "p2" });
    expect(sim.s).toMatchObject({ hostId: "p2", ownerId: "p2", ownerAccountId: null });
    sim.act({ type: "leave", playerId: "p3" });
    const before = sim.s;
    expect(sim.act({ type: "host", playerId: "p2", target: "p3" }).state).toBe(before);
  });
});

describe("the reducer", () => {
  it("never changes the room it was given", () => {
    const sim = lobby();
    const before = structuredClone(sim.s);
    const given = sim.s;
    const start: RoundsAction = { type: "start", playerId: "p1", initials: INITIALS.slice(0, sim.s.settings.roundCount) };
    expect(sim.act(start).state).not.toBe(given);
    expect(given).toEqual(before);
  });

  it("a view lists each player exactly like this", () => {
    const sim = lobby();
    expect(JSON.stringify(sim.view("p2").players[0])).toBe('{"id":"p1","name":"Ana","avatar":{"kind":"emoji","emoji":"🦊"},"friendId":null,"score":0,"connected":true,"host":true,"foundCount":0}');
  });
});
