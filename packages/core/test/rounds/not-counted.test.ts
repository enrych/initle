import { describe, expect, it } from "vitest";
import { NOT_COUNTED_LIMIT } from "../../src";
import { NAMES, RoundsSim, playing } from "./harness";

const notCounted = (sim: RoundsSim, playerId: string, text: string, receivedAt = sim.t) => sim.act({ type: "not-counted", playerId, text, receivedAt });

const shows = (view: unknown, text: string) => JSON.stringify(view).includes(text);

/** Ana typed two entries that didn't count, Ben one; Cy found a name. */
function withEntriesThatDidNotCount() {
  const sim = playing({ roundMs: 60_000 });
  sim.t = 10_000;
  notCounted(sim, "p1", "Butter Bhicken");
  notCounted(sim, "p1", "big bird");
  notCounted(sim, "p2", "Bob the Blob");
  sim.find("p3", NAMES.breakingBad);
  return sim;
}

function expectOnlyTheTypistSeesThem(sim: RoundsSim) {
  expect(sim.view("p1").round!.myNotCounted).toEqual(["Butter Bhicken", "big bird"]);
  expect(sim.view("p2").round!.myNotCounted).toEqual(["Bob the Blob"]);
  expect(sim.view("p3").round!.myNotCounted).toEqual([]);
  expect(sim.view(null).round!.myNotCounted).toEqual([]);
  for (const viewer of ["p2", "p3", null]) {
    expect(shows(sim.view(viewer), "Butter Bhicken")).toBe(false);
    expect(shows(sim.view(viewer), "big bird")).toBe(false);
  }
  for (const viewer of ["p1", "p3", null]) expect(shows(sim.view(viewer), "Bob the Blob")).toBe(false);
}

describe("entries that didn't count", () => {
  it("are kept for the player who typed them, in the order typed, and shown to nobody else during the round", () => {
    const sim = withEntriesThatDidNotCount();
    expect(sim.round.notCounted).toEqual({ p1: ["Butter Bhicken", "big bird"], p2: ["Bob the Blob"] });
    expectOnlyTheTypistSeesThem(sim);
  });

  it("stay with the reveal, still only for the player who typed them", () => {
    const sim = withEntriesThatDidNotCount();
    sim.endRound();
    expect(sim.revealed.notCounted).toEqual({ p1: ["Butter Bhicken", "big bird"], p2: ["Bob the Blob"] });
    expectOnlyTheTypistSeesThem(sim);
  });

  it("go with the round: the next one starts with none, and so does the leaderboard", () => {
    const sim = withEntriesThatDidNotCount();
    sim.endRound();
    sim.endReveal();
    expect(sim.round.notCounted).toEqual({});
    expect(sim.view("p1").round!.myNotCounted).toEqual([]);
    sim.act({ type: "end", playerId: "p1" });
    expect(shows(sim.s, "Butter Bhicken")).toBe(false);
  });

  it("never count as finds", () => {
    const sim = withEntriesThatDidNotCount();
    expect(sim.view("p2").players.map((player) => player.foundCount)).toEqual([0, 0, 1]);
    sim.endRound();
    expect(sim.view("p2").players.map((player) => [player.foundCount, player.score])).toEqual([[0, 0], [0, 0], [1, 3]]);
  });

  it("are kept once per exact text", () => {
    const sim = withEntriesThatDidNotCount();
    const before = sim.s;
    expect(notCounted(sim, "p1", "big bird")).toEqual({ state: before, events: [] });
    notCounted(sim, "p1", "Big Bird");
    notCounted(sim, "p2", "big bird");
    expect(sim.round.notCounted).toEqual({ p1: ["Butter Bhicken", "big bird", "Big Bird"], p2: ["Bob the Blob", "big bird"] });
  });

  it("are kept up to a limit per player in a round", () => {
    const sim = playing();
    for (let n = 1; n <= NOT_COUNTED_LIMIT; n++) notCounted(sim, "p1", `entry ${n}`);
    const full = sim.s;
    expect(notCounted(sim, "p1", "one too many").state).toBe(full);
    expect(sim.round.notCounted.p1).toHaveLength(NOT_COUNTED_LIMIT);
    notCounted(sim, "p2", "one too many");
    expect(sim.round.notCounted.p2).toEqual(["one too many"]);
  });

  it("are taken under the same clock as finds: by when the server received them, never once paused or over", () => {
    const sim = playing({ roundMs: 60_000 });
    sim.t = 20_000;
    sim.act({ type: "pause", playerId: "p1" });
    notCounted(sim, "p1", "before the pause", 19_999);
    const paused = sim.s;
    expect(notCounted(sim, "p1", "during the pause", 20_000).state).toBe(paused);
    sim.act({ type: "resume", playerId: "p1" });
    sim.t = 61_000;
    notCounted(sim, "p1", "just in time", 59_999);
    const due = sim.s;
    expect(notCounted(sim, "p1", "too late", 60_000).state).toBe(due);
    expect(notCounted(sim, "stranger", "no seat", 59_000).state).toBe(due);
    expect(sim.round.notCounted).toEqual({ p1: ["before the pause", "just in time"] });
    sim.act({ type: "round-end", misses: [] });
    const revealing = sim.s;
    expect(notCounted(sim, "p1", "after the round", 59_000).state).toBe(revealing);
  });

  it("go with a kicked player, during the round and during the reveal", () => {
    const playingRound = withEntriesThatDidNotCount();
    playingRound.act({ type: "kick", playerId: "p1", target: "p2" });
    expect(playingRound.round.notCounted).toEqual({ p1: ["Butter Bhicken", "big bird"] });

    const revealing = withEntriesThatDidNotCount();
    revealing.endRound();
    revealing.act({ type: "kick", playerId: "p1", target: "p2" });
    expect(revealing.revealed.notCounted).toEqual({ p1: ["Butter Bhicken", "big bird"] });
  });
});
