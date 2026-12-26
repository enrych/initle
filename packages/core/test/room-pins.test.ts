// Room mechanics pinned before they were shared with the rounds engine: each case below was untested.
import { describe, expect, it } from "vitest";
import { CONFIG, initialRoom, reduce, toView, type Action } from "../src";
import { items, lobby, packItems, Sim } from "./harness";

const acct = (x: string) => ({ accountId: `acct-${x}`, friendId: `F${x}` });

function fullRoom() {
  const sim = new Sim();
  sim.act({ type: "create", code: "BCDF" });
  for (let n = 1; n <= CONFIG.MAX_PLAYERS; n++) sim.act({ type: "join", playerId: `p${n}`, token: `tok-p${n}-xxxx`, name: `Player ${n}`, avatar: "🦊" });
  return sim;
}

describe("taking a seat", () => {
  it("a new seat is stored exactly like this", () => {
    const sim = new Sim();
    sim.t = 7;
    sim.act({ type: "create", code: "BCDF" });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "  Ada  ", avatar: "🦊", account: acct("A") });
    expect(JSON.stringify(sim.s.players.p1)).toBe(
      '{"id":"p1","token":"tok-ada-xxxx","name":"Ada","avatar":"🦊","accountId":"acct-A","friendId":"FA","score":0,"connected":true,"joinedAt":7,' +
        '"guessTimes":[],"lastReact":null,"stats":{"solves":0,"firstSolves":0,"fooled":0,"foundReal":0,"fastest":null}}',
    );
    expect(sim.s).toMatchObject({ order: ["p1"], hostId: "p1", ownerId: "p1" });
  });

  it("each refusal has its own code and message, and changes nothing", () => {
    const sim = lobby();
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    const cases: [Extract<Action, { type: "join" }>, string, string][] = [
      [{ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", avatar: "🦊" }, "BANNED", "The host removed you from this room."],
      [{ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "   ", avatar: "🦊" }, "BAD_NAME", "Pick a name."],
      [{ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "shit head", avatar: "🦊" }, "BAD_NAME", "Pick a different name."],
      [{ type: "join", playerId: "p2", token: "tok-wrong-xx", name: "Ben", avatar: "🦊" }, "UNKNOWN_PLAYER", "Session mismatch. Reload to rejoin."],
    ];
    for (const [action, code, message] of cases) {
      const before = sim.s;
      expect(sim.act(action).error).toEqual({ to: action.playerId, code, message });
      expect(sim.s).toBe(before);
    }
    expect(reduce(initialRoom(), cases[0]![0], 0).error).toEqual({ to: "p3", code: "ROOM_NOT_FOUND", message: "That room doesn't exist." });
  });

  it("a full room turns a new seat away, but a seated player can still come back", () => {
    const sim = fullRoom();
    expect(sim.s.order).toHaveLength(CONFIG.MAX_PLAYERS);
    expect(sim.act({ type: "join", playerId: "late", token: "tok-late-xxx", name: "Late", avatar: "🦊" }).error).toEqual({ to: "late", code: "ROOM_FULL", message: "This room is full." });
    sim.act({ type: "leave", playerId: "p4" });
    expect(sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Back", avatar: "🐼" }).error).toBeUndefined();
    expect(sim.s.players.p4).toMatchObject({ connected: true, name: "Back", avatar: "🐼" });
  });

  it("coming back keeps the seat's score, and takes the account the Worker now knows", () => {
    const sim = lobby({ fake: false, rounds: 3 });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    sim.act({ type: "guess", playerId: "p2", text: sim.s.round!.item.text });
    while (sim.s.phase !== "reveal") sim.next();
    const score = sim.s.players.p2!.score;
    expect(score).toBeGreaterThan(0);
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", avatar: "🦊", account: acct("B") });
    expect(sim.s.players.p2).toMatchObject({ score, connected: true, accountId: "acct-B", friendId: "FB" });
  });

  it("a room created for an account has no owner until that account sits, and gives it the lobby's host", () => {
    const sim = new Sim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A" });
    sim.act({ type: "join", playerId: "p2", token: "tok-bo-xxxx", name: "Bo", avatar: "🐼" });
    expect(sim.s).toMatchObject({ ownerId: null, hostId: "p2" });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊", account: acct("A") });
    expect(sim.s).toMatchObject({ ownerId: "p1", hostId: "p1" });
  });

  it("mid-game, the owner coming back doesn't take hosting from whoever has it", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.act({ type: "leave", playerId: "p1" });
    expect(sim.s.hostId).toBe("p2");
    sim.act({ type: "join", playerId: "p1", token: "tok-p1-xxxx", name: "Ana", avatar: "🦊" });
    expect(sim.s.hostId).toBe("p2");
  });
});

describe("leaving", () => {
  it("everyone leaving a lobby pauses nothing, and keeps the last host", () => {
    const sim = lobby();
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    expect(sim.s).toMatchObject({ paused: null, deadline: null, hostId: "p3" });
  });

  it("everyone leaving a race doesn't stop its clock", () => {
    const sim = lobby({ mode: "race", packs: ["idioms"] });
    sim.act({ type: "start", playerId: "p1", items: packItems(["idioms"]), seed: 42 });
    sim.next();
    const deadline = sim.s.deadline;
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    expect(sim.s).toMatchObject({ paused: null, deadline });
  });

  it("a game the host paused stays paused when everyone leaves and someone returns", () => {
    const sim = lobby({ fake: false });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.act({ type: "pause", playerId: "p1" });
    const paused = sim.s.paused;
    for (const id of ["p1", "p2", "p3"]) sim.act({ type: "leave", playerId: id });
    sim.act({ type: "join", playerId: "p2", token: "tok-p2-xxxx", name: "Ben", avatar: "🦊" });
    expect(sim.s.paused).toEqual(paused);
    expect(sim.s.deadline).toBeNull();
  });
});

describe("kicking", () => {
  it("bans the seat's token and account, and tells everyone who went", () => {
    const sim = lobby();
    sim.act({ type: "join", playerId: "p4", token: "tok-dee-xxxx", name: "Dee", avatar: "🐸", account: acct("D") });
    expect(sim.act({ type: "kick", playerId: "p1", target: "p4" }).events).toEqual([{ type: "kicked", playerId: "p4" }]);
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    expect(sim.s).toMatchObject({ order: ["p1", "p2"], banned: ["tok-dee-xxxx", "tok-p3-xxxx"], bannedAccounts: ["acct-D"], hostId: "p1" });
  });
});

describe("handing over hosting", () => {
  it("the new host owns the room, with their account; an away player can't be handed it", () => {
    const sim = lobby();
    sim.act({ type: "join", playerId: "p4", token: "tok-dee-xxxx", name: "Dee", avatar: "🐸", account: acct("D") });
    sim.act({ type: "host", playerId: "p1", target: "p4" });
    expect(sim.s).toMatchObject({ hostId: "p4", ownerId: "p4", ownerAccountId: "acct-D" });
    sim.act({ type: "host", playerId: "p4", target: "p2" });
    expect(sim.s).toMatchObject({ hostId: "p2", ownerId: "p2", ownerAccountId: null });
    sim.act({ type: "leave", playerId: "p3" });
    const before = sim.s;
    expect(sim.act({ type: "host", playerId: "p2", target: "p3" }).state).toBe(before);
  });
});

describe("Classic standings", () => {
  it("equal scores share a rank and keep seat order; the delta is the round's points", () => {
    const sim = lobby({ fake: false, rounds: 3 });
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    sim.next();
    sim.act({ type: "guess", playerId: "p3", text: sim.s.round!.item.text });
    while (sim.s.phase !== "reveal") sim.next();
    const points = sim.s.players.p3!.score;
    expect(JSON.stringify(toView(sim.s, "p1", sim.t).standings)).toBe(
      JSON.stringify([
        { id: "p3", score: points, delta: points, rank: 1 },
        { id: "p1", score: 0, delta: 0, rank: 2 },
        { id: "p2", score: 0, delta: 0, rank: 2 },
      ]),
    );
  });
});

describe("starting", () => {
  it("names how many players a game needs", () => {
    const sim = lobby();
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "leave", playerId: "p3" });
    expect(sim.act({ type: "start", playerId: "p1", items, seed: 1 }).error).toEqual({ to: "p1", code: "NOT_ENOUGH_PLAYERS", message: "Need at least 2 players." });
  });
});

describe("the reducer", () => {
  it("throws on an action it doesn't know", () => {
    expect(() => reduce(initialRoom(), { type: "nope" } as unknown as Action, 0)).toThrow("reduce: unknown action nope");
  });

  it("never changes the room it was given", () => {
    const sim = lobby();
    const before = structuredClone(sim.s);
    const given = sim.s;
    sim.act({ type: "start", playerId: "p1", items, seed: 1 });
    expect(given).toEqual(before);
  });

  it("a view lists each player exactly like this", () => {
    const sim = lobby();
    expect(JSON.stringify(toView(sim.s, "p2", sim.t).players[0])).toBe(
      '{"id":"p1","name":"Ana","avatar":"🦊","friendId":null,"score":0,"connected":true,"host":true,"progress":0,"ready":false}',
    );
  });
});
