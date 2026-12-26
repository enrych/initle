import { describe, expect, it } from "vitest";
import { NAMES, RoundsSim, lobby, playing } from "./harness";

/** Whether a serialised view gives the name away, by its text or its id. */
const shows = (view: unknown, found: { nameId: number; name: string }) => {
  const json = JSON.stringify(view);
  return json.includes(found.name) || json.includes(String(found.nameId));
};

/** Ana found Breaking Bad and Big Bang, Ben found Bad Boys, Cy nothing yet. */
function midRound() {
  const sim = playing();
  sim.t = 10_000;
  sim.find("p1", NAMES.breakingBad);
  sim.find("p1", NAMES.bigBang);
  sim.find("p2", NAMES.badBoys);
  return sim;
}

function expectAnswersHidden(sim: RoundsSim) {
  expect(sim.view("p1").round!.myFinds).toEqual([NAMES.breakingBad, NAMES.bigBang]);
  expect(sim.view("p2").round!.myFinds).toEqual([NAMES.badBoys]);
  expect(sim.view("p3").round!.myFinds).toEqual([]);
  expect(shows(sim.view("p1"), NAMES.badBoys)).toBe(false);
  for (const viewer of ["p2", "p3", null]) {
    expect(shows(sim.view(viewer), NAMES.breakingBad)).toBe(false);
    expect(shows(sim.view(viewer), NAMES.bigBang)).toBe(false);
  }
  expect(shows(sim.view("p3"), NAMES.badBoys)).toBe(false);
  expect(shows(sim.view(null), NAMES.badBoys)).toBe(false);
  for (const viewer of ["p1", "p2", "p3", null]) {
    expect(sim.view(viewer).reveal).toBeNull();
    expect(sim.view(viewer).players.map((player) => [player.id, player.foundCount])).toEqual([["p1", 2], ["p2", 1], ["p3", 0]]);
  }
}

describe("answers stay hidden until the round ends", () => {
  it("during a round a player sees their own finds, and only how many each other player has", () => {
    expectAnswersHidden(midRound());
  });

  it("the stage screen never shows an answer during a round", () => {
    const stage = midRound().view(null);
    expect(stage.me).toBeNull();
    expect(stage.round).toEqual({ index: 0, total: 5, initials: "B B", playerIds: ["p1", "p2", "p3"], myFinds: [] });
    for (const found of Object.values(NAMES)) expect(shows(stage, found)).toBe(false);
  });

  it("still hidden while the game is paused", () => {
    const sim = midRound();
    sim.act({ type: "pause", playerId: "p1" });
    expectAnswersHidden(sim);
  });

  it("still hidden once the clock has run out, until the server ends the round", () => {
    const sim = midRound();
    sim.toDeadline();
    sim.act({ type: "tick" });
    expect(sim.s.phase).toBe("round");
    expectAnswersHidden(sim);
  });

  it("hidden from a player who joins mid-round, and from one who comes back to their seat", () => {
    const sim = midRound();
    sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", avatar: "🐸" });
    sim.act({ type: "leave", playerId: "p3" });
    sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", avatar: "🦊" });
    for (const viewer of ["p3", "p4"]) for (const found of Object.values(NAMES)) expect(shows(sim.view(viewer), found)).toBe(false);
    expect(sim.view("p4").round).toMatchObject({ playerIds: ["p1", "p2", "p3"], myFinds: [] });
  });

  it("a view never carries a seat's token or account", () => {
    const sim = new RoundsSim();
    sim.act({ type: "create", code: "BCDF", ownerAccountId: "acct-A" });
    sim.act({ type: "join", playerId: "p1", token: "tok-ada-xxxx", name: "Ada", avatar: "🦊", account: { accountId: "acct-A", friendId: "FA" } });
    for (const viewer of ["p1", null]) {
      const json = JSON.stringify(sim.view(viewer));
      expect(json).not.toContain("acct-");
      expect(json).not.toContain("tok-");
    }
  });
});

describe("the reveal shows everything, to everyone", () => {
  it("who found what, what each name scored, each player's points and the names nobody found", () => {
    const sim = midRound();
    sim.endRound([NAMES.bugsBunny]);
    const reveal = {
      names: [
        { ...NAMES.breakingBad, finderIds: ["p1"], points: 3 },
        { ...NAMES.bigBang, finderIds: ["p1"], points: 3 },
        { ...NAMES.badBoys, finderIds: ["p2"], points: 3 },
      ],
      misses: [NAMES.bugsBunny],
      pointsByPlayer: { p1: 6, p2: 3, p3: 0 },
    };
    for (const viewer of ["p1", "p2", "p3", null]) {
      const view = sim.view(viewer);
      expect(view.phase).toBe("reveal");
      expect(view.reveal).toEqual(reveal);
      expect(view.players.map((player) => [player.score, player.foundCount])).toEqual([[6, 2], [3, 1], [0, 0]]);
    }
    expect(sim.view("p1").round!.myFinds).toEqual([NAMES.breakingBad, NAMES.bigBang]);
    expect(sim.view("p3").round!.myFinds).toEqual([]);
  });

  it("is gone once the next round starts", () => {
    const sim = midRound();
    sim.endRound();
    sim.endReveal();
    for (const viewer of ["p1", null]) {
      const view = sim.view(viewer);
      expect(view.reveal).toBeNull();
      expect(view.round).toEqual({ index: 1, total: 5, initials: "S M", playerIds: ["p1", "p2", "p3"], myFinds: [] });
      expect(view.players.map((player) => player.foundCount)).toEqual([0, 0, 0]);
      for (const found of Object.values(NAMES)) expect(shows(view, found)).toBe(false);
    }
  });
});

describe("what every view carries", () => {
  it("the lobby: settings, seats and the host, and no round", () => {
    const sim = lobby({ roundCount: 7, roundMs: 120_000 });
    sim.t = 42;
    expect(sim.view("p2")).toEqual({
      code: "BCDF",
      me: "p2",
      hostId: "p1",
      phase: "lobby",
      settings: { roundCount: 7, roundMs: 120_000 },
      deadline: null,
      paused: null,
      serverNow: 42,
      players: [
        { id: "p1", name: "Ana", avatar: "🦊", friendId: null, score: 0, connected: true, host: true, foundCount: 0 },
        { id: "p2", name: "Ben", avatar: "🦊", friendId: null, score: 0, connected: true, host: false, foundCount: 0 },
        { id: "p3", name: "Cy", avatar: "🦊", friendId: null, score: 0, connected: true, host: false, foundCount: 0 },
      ],
      invites: [],
      round: null,
      reveal: null,
      standings: null,
    });
  });

  it("the clock: the round's deadline, and the pause that froze it", () => {
    const sim = playing({ roundMs: 90_000 });
    expect(sim.view(null)).toMatchObject({ phase: "round", deadline: 90_000, paused: null });
    sim.t = 30_000;
    sim.act({ type: "pause", playerId: "p1" });
    expect(sim.view(null)).toMatchObject({ deadline: null, paused: { since: 30_000, remaining: 60_000, auto: false }, serverNow: 30_000 });
  });
});
