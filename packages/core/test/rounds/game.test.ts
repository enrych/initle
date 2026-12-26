import { describe, expect, it } from "vitest";
import { ROUND_REVEAL_MS, type RoundsAction } from "../../src";
import { INITIALS, NAMES, RoundsSim, lobby } from "./harness";

const ROUND_MS = 60_000;

/** Between games a room carries nothing of the last one but the scores. */
function expectNoGame(sim: RoundsSim) {
  expect(sim.s).not.toHaveProperty("round");
  expect(sim.s).not.toHaveProperty("initials");
}

const scores = (sim: RoundsSim) => sim.s.order.map((id) => sim.s.players[id]!.score);

/** Three players, three rounds. Every action goes through `sim.act`, so a test can wrap it. */
function playWholeGame(sim: RoundsSim) {
  playRoundOfUniqueSharedDuplicateAndLateFinds(sim);
  hostMovesOnBeforeTheRevealRunsOut(sim);
  playRoundWithAJoinerAPauseAndALeaver(sim);
  revealRunsOutByItself(sim);
  playLastRoundWithTheJoinerAndTheEmptySeat(sim);
  lastRevealEndsInTheLeaderboard(sim);
}

function playRoundOfUniqueSharedDuplicateAndLateFinds(sim: RoundsSim) {
  sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 3) });
  expect(sim.s).toMatchObject({ phase: "round", deadline: ROUND_MS, round: { index: 0, initials: "B B", playerIds: ["p1", "p2", "p3"] } });
  sim.t = 5_000;
  sim.find("p1", NAMES.breakingBad);
  sim.find("p2", NAMES.bigBang);
  sim.find("p1", NAMES.bigBang);
  sim.find("p3", NAMES.badBoys);
  for (const id of ["p1", "p2", "p3"]) sim.find(id, NAMES.babyBoom);
  const beforeDuplicate = sim.s;
  expect(sim.find("p1", NAMES.breakingBad)).toEqual({ state: beforeDuplicate, events: [] });
  expect(scores(sim)).toEqual([0, 0, 0]);

  sim.toDeadline();
  const beforeLateFind = sim.s;
  expect(sim.find("p2", NAMES.bugsBunny).state).toBe(beforeLateFind);
  sim.act({ type: "round-end", misses: [NAMES.bugsBunny] });
  expect(sim.s).toMatchObject({ phase: "reveal", deadline: ROUND_MS + ROUND_REVEAL_MS });
  expect(sim.revealed).toEqual({
    index: 0,
    initials: "B B",
    playerIds: ["p1", "p2", "p3"],
    names: [
      { ...NAMES.breakingBad, finderIds: ["p1"], points: 3 },
      { ...NAMES.bigBang, finderIds: ["p1", "p2"], points: 2 },
      { ...NAMES.babyBoom, finderIds: ["p1", "p2", "p3"], points: 1 },
      { ...NAMES.badBoys, finderIds: ["p3"], points: 3 },
    ],
    misses: [NAMES.bugsBunny],
  });
  expect(scores(sim)).toEqual([6, 3, 4]);
}

function hostMovesOnBeforeTheRevealRunsOut(sim: RoundsSim) {
  sim.t = 70_000;
  sim.act({ type: "next", playerId: "p1" });
  expect(sim.s).toMatchObject({ phase: "round", deadline: 70_000 + ROUND_MS, round: { index: 1, initials: "S M", playerIds: ["p1", "p2", "p3"], finds: {} } });
}

function playRoundWithAJoinerAPauseAndALeaver(sim: RoundsSim) {
  sim.t = 75_000;
  sim.act({ type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", avatar: "🐸" });
  const beforeJoinerFind = sim.s;
  expect(sim.find("p4", NAMES.steveMartin).state).toBe(beforeJoinerFind);
  sim.t = 80_000;
  sim.find("p1", NAMES.spiderMan);
  sim.find("p3", NAMES.spiderMan);
  sim.t = 90_000;
  sim.act({ type: "pause", playerId: "p1" });
  expect(sim.s).toMatchObject({ deadline: null, paused: { since: 90_000, remaining: 40_000, auto: false } });
  const whilePaused = sim.s;
  expect(sim.find("p2", NAMES.steveMartin).state).toBe(whilePaused);
  sim.t = 390_000;
  sim.act({ type: "resume", playerId: "p1" });
  expect(sim.s).toMatchObject({ deadline: 430_000, paused: null });
  sim.act({ type: "leave", playerId: "p3" });
  sim.find("p2", NAMES.steveMartin);
  sim.endRound();
  expect(sim.revealed.names).toEqual([
    { ...NAMES.spiderMan, finderIds: ["p1", "p3"], points: 2 },
    { ...NAMES.steveMartin, finderIds: ["p2"], points: 3 },
  ]);
  expect(scores(sim)).toEqual([8, 6, 6, 0]);
}

function revealRunsOutByItself(sim: RoundsSim) {
  sim.endReveal();
  expect(sim.s).toMatchObject({ phase: "round", deadline: 460_000 + ROUND_MS, round: { index: 2, initials: "T D K", playerIds: ["p1", "p2", "p3", "p4"] } });
}

function playLastRoundWithTheJoinerAndTheEmptySeat(sim: RoundsSim) {
  sim.find("p4", NAMES.darkKnight);
  sim.find("p1", NAMES.daVinciKid);
  sim.find("p2", NAMES.daVinciKid);
  sim.endRound();
  expect(sim.revealed.names).toEqual([
    { ...NAMES.daVinciKid, finderIds: ["p1", "p2"], points: 3 },
    { ...NAMES.darkKnight, finderIds: ["p4"], points: 4 },
  ]);
  expect(scores(sim)).toEqual([11, 9, 6, 4]);
}

function lastRevealEndsInTheLeaderboard(sim: RoundsSim) {
  sim.endReveal();
  expect(sim.s).toMatchObject({ phase: "final", deadline: null });
  expectNoGame(sim);
  expect(sim.view("p2").standings).toEqual([
    { id: "p1", score: 11, rank: 1 },
    { id: "p2", score: 9, rank: 2 },
    { id: "p3", score: 6, rank: 3 },
    { id: "p4", score: 4, rank: 4 },
  ]);
}

describe("a whole game", () => {
  it("three players, three rounds: every find, the scores after each round, and the leaderboard", () => {
    playWholeGame(lobby({ roundCount: 3, roundMs: ROUND_MS }));
  });

  it("plays out the same when the room is saved and loaded as JSON after every action", () => {
    const sim = lobby({ roundCount: 3, roundMs: ROUND_MS });
    const act = sim.act.bind(sim);
    sim.act = (action: RoundsAction) => {
      const result = act(action);
      const loaded = JSON.parse(JSON.stringify(sim.s));
      expect(loaded).toEqual(sim.s);
      sim.s = loaded;
      return result;
    };
    playWholeGame(sim);
  });

  it("an action that changes nothing returns the very room it was given, and nothing is ever changed in place", () => {
    const sim = lobby({ roundCount: 3 });
    const before = structuredClone(sim.s);
    const given = sim.s;
    sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(0, 3) });
    expect(given).toEqual(before);
    const started = sim.s;
    expect(sim.act({ type: "tick" }).state).toBe(started);
  });

  it("the host takes everyone still here back to the lobby for another game", () => {
    const sim = lobby({ roundCount: 3, roundMs: ROUND_MS });
    expect(sim.act({ type: "again", playerId: "p1" }).error).toEqual({ to: "p1", code: "BAD_PHASE", message: "The game isn't over yet." });
    playWholeGame(sim);
    expect(sim.act({ type: "again", playerId: "p2" }).error).toEqual({ to: "p2", code: "NOT_HOST", message: "Only the host can restart." });
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "lobby", order: ["p1", "p2", "p4"], deadline: null, paused: null, hostId: "p1" });
    expectNoGame(sim);
    expect(sim.s.order.map((id) => sim.s.players[id]!.score)).toEqual([0, 0, 0]);
    expect(sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(3, 6) }).error).toBeUndefined();
    expect(sim.round).toMatchObject({ index: 0, initials: "R P", playerIds: ["p1", "p2", "p4"] });
  });
});
