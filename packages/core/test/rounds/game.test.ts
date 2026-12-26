import { describe, expect, it } from "vitest";
import { ROUND_REVEAL_MS, emojiAvatar, type RoundsAction } from "../../src";
import { INITIALS, NAMES, RoundsSim, lobby, told } from "./harness";

const ROUND_MS = 60_000;

const DEE_JOINS: RoundsAction = { type: "join", playerId: "p4", token: "tok-p4-xxxx", name: "Dee", avatar: emojiAvatar("🐸") };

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
  playRoundWithALatecomerAPauseAndALeaver(sim);
  revealRunsOutByItself(sim);
  playLastRoundWithTheLeaverComingBack(sim);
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
  sim.act({ type: "not-counted", playerId: "p2", text: "big bird", receivedAt: sim.t });
  for (const id of ["p1", "p2", "p3"]) sim.find(id, NAMES.babyBoom);
  const beforeDuplicate = sim.s;
  expect(sim.find("p1", NAMES.breakingBad)).toEqual({ state: beforeDuplicate, events: told("p1", "already-found") });
  expect(scores(sim)).toEqual([0, 0, 0]);

  sim.toDeadline();
  const beforeLateFind = sim.s;
  expect(sim.find("p2", NAMES.bugsBunny)).toEqual({ state: beforeLateFind, events: told("p2", "too-late") });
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
    notCounted: { p2: ["big bird"] },
  });
  expect(scores(sim)).toEqual([6, 3, 4]);
}

function hostMovesOnBeforeTheRevealRunsOut(sim: RoundsSim) {
  sim.t = 70_000;
  sim.act({ type: "next", playerId: "p1" });
  expect(sim.s).toMatchObject({ phase: "round", deadline: 70_000 + ROUND_MS, round: { index: 1, initials: "S M", playerIds: ["p1", "p2", "p3"], finds: {}, notCounted: {} } });
}

function playRoundWithALatecomerAPauseAndALeaver(sim: RoundsSim) {
  sim.t = 75_000;
  const beforeLatecomer = sim.s;
  expect(sim.act(DEE_JOINS)).toEqual({ state: beforeLatecomer, events: [], error: { to: "p4", code: "GAME_IN_PROGRESS", message: "Game in progress. You'll be in the next one." } });
  sim.t = 80_000;
  sim.find("p1", NAMES.spiderMan);
  sim.find("p3", NAMES.spiderMan);
  sim.t = 90_000;
  sim.act({ type: "pause", playerId: "p1" });
  expect(sim.s).toMatchObject({ deadline: null, paused: { since: 90_000, remaining: 40_000, auto: false } });
  const whilePaused = sim.s;
  expect(sim.find("p2", NAMES.steveMartin)).toEqual({ state: whilePaused, events: told("p2", "paused") });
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
  expect(scores(sim)).toEqual([8, 6, 6]);
}

function revealRunsOutByItself(sim: RoundsSim) {
  sim.endReveal();
  expect(sim.s).toMatchObject({ phase: "round", deadline: 460_000 + ROUND_MS, round: { index: 2, initials: "T D K", playerIds: ["p1", "p2"] } });
}

function playLastRoundWithTheLeaverComingBack(sim: RoundsSim) {
  sim.find("p1", NAMES.darkKnight);
  sim.t += 10_000;
  sim.act({ type: "join", playerId: "p3", token: "tok-p3-xxxx", name: "Cy", avatar: emojiAvatar("🦊") });
  expect(sim.round.playerIds).toEqual(["p1", "p2", "p3"]);
  expect(sim.s.players.p3).toMatchObject({ connected: true, score: 6 });
  sim.find("p2", NAMES.daVinciKid);
  sim.find("p3", NAMES.daVinciKid);
  sim.endRound();
  expect(sim.revealed.names).toEqual([
    { ...NAMES.darkKnight, finderIds: ["p1"], points: 3 },
    { ...NAMES.daVinciKid, finderIds: ["p2", "p3"], points: 2 },
  ]);
  expect(scores(sim)).toEqual([11, 8, 8]);
}

function lastRevealEndsInTheLeaderboard(sim: RoundsSim) {
  sim.endReveal();
  expect(sim.s).toMatchObject({ phase: "final", deadline: null });
  expectNoGame(sim);
  expect(sim.view("p2").standings).toEqual([
    { id: "p1", score: 11, rank: 1 },
    { id: "p2", score: 8, rank: 2 },
    { id: "p3", score: 8, rank: 2 },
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
    sim.act({ type: "leave", playerId: "p2" });
    sim.act({ type: "again", playerId: "p1" });
    expect(sim.s).toMatchObject({ phase: "lobby", order: ["p1", "p3"], deadline: null, paused: null, hostId: "p1" });
    expectNoGame(sim);
    expect(scores(sim)).toEqual([0, 0]);
    expect(sim.act(DEE_JOINS).error).toBeUndefined();
    expect(sim.act({ type: "start", playerId: "p1", initials: INITIALS.slice(3, 6) }).error).toBeUndefined();
    expect(sim.round).toMatchObject({ index: 0, initials: "R P", playerIds: ["p1", "p3", "p4"] });
  });
});
