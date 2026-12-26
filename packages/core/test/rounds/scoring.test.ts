import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src";
import { NAMES, RoundsSim, playing } from "./harness";

const scores = (sim: RoundsSim) => Object.fromEntries(sim.s.order.map((id) => [id, sim.s.players[id]!.score]));

describe("a name scores 1 + the players in the round who didn't find it", () => {
  it("alone in the round, every name is worth 1", () => {
    const sim = playing();
    sim.act({ type: "kick", playerId: "p1", target: "p2" });
    sim.act({ type: "kick", playerId: "p1", target: "p3" });
    sim.find("p1", NAMES.breakingBad);
    sim.find("p1", NAMES.bigBang);
    sim.endRound();
    expect(sim.s.round!.reveal!.names.map((found) => found.points)).toEqual([1, 1]);
    expect(scores(sim)).toEqual({ p1: 2 });
  });

  it("a name everyone found is worth 1 to each", () => {
    const sim = playing();
    for (const id of ["p1", "p2", "p3"]) sim.find(id, NAMES.breakingBad);
    sim.endRound();
    expect(sim.s.round!.reveal!.names).toEqual([{ ...NAMES.breakingBad, finderIds: ["p1", "p2", "p3"], points: 1 }]);
    expect(scores(sim)).toEqual({ p1: 1, p2: 1, p3: 1 });
  });

  it("a round where nobody found anything scores nobody, and still shows what was missed", () => {
    const sim = playing();
    sim.endRound([NAMES.bugsBunny]);
    expect(sim.s.round!.reveal).toEqual({ names: [], misses: [NAMES.bugsBunny] });
    expect(scores(sim)).toEqual({ p1: 0, p2: 0, p3: 0 });
    expect(sim.view("p1").reveal!.pointsByPlayer).toEqual({ p1: 0, p2: 0, p3: 0 });
  });

  it("a name only one player found is worth the size of the round", () => {
    const sim = playing();
    for (let n = 4; n <= CONFIG.MAX_PLAYERS; n++) sim.act({ type: "join", playerId: `p${n}`, token: `tok-p${n}-xxxx`, name: `Player ${n}`, avatar: "🦊" });
    sim.find("p2", NAMES.breakingBad);
    sim.endRound();
    expect(scores(sim).p2).toBe(3);
    sim.endReveal();
    sim.find("p2", NAMES.spiderMan);
    sim.endRound();
    expect(sim.s.round!.reveal!.names[0]!.points).toBe(CONFIG.MAX_PLAYERS);
    expect(scores(sim).p2).toBe(3 + CONFIG.MAX_PLAYERS);
  });

  it("a player is credited once per name in a round, and again in a later round", () => {
    const sim = playing();
    sim.find("p1", NAMES.breakingBad);
    sim.find("p1", { ...NAMES.breakingBad, name: "breaking bad" });
    expect(sim.s.round!.finds.p1).toEqual([NAMES.breakingBad]);
    sim.endRound();
    sim.endReveal();
    sim.find("p1", NAMES.breakingBad);
    sim.endRound();
    expect(scores(sim).p1).toBe(3 + 3);
  });

  it("each round's points add to the scores from the rounds before", () => {
    const sim = playing();
    sim.find("p1", NAMES.breakingBad);
    sim.find("p2", NAMES.breakingBad);
    sim.endRound();
    expect(scores(sim)).toEqual({ p1: 2, p2: 2, p3: 0 });
    sim.endReveal();
    sim.find("p3", NAMES.spiderMan);
    sim.find("p1", NAMES.steveMartin);
    sim.find("p2", NAMES.steveMartin);
    sim.endRound();
    expect(sim.view("").reveal!.pointsByPlayer).toEqual({ p1: 2, p2: 2, p3: 3 });
    expect(scores(sim)).toEqual({ p1: 4, p2: 4, p3: 3 });
  });
});

describe("the leaderboard", () => {
  it("equal scores share a rank and keep their seat order", () => {
    const sim = playing({ roundCount: 3 });
    sim.find("p3", NAMES.breakingBad);
    sim.find("p3", NAMES.bigBang);
    sim.find("p1", NAMES.badBoys);
    sim.find("p2", NAMES.babyBoom);
    for (let round = 0; round < 3; round++) {
      sim.endRound();
      expect(sim.view("p1").standings).toBeNull();
      sim.endReveal();
    }
    expect(sim.view("p1").standings).toEqual([
      { id: "p3", score: 6, rank: 1 },
      { id: "p1", score: 3, rank: 2 },
      { id: "p2", score: 3, rank: 2 },
    ]);
  });
});
