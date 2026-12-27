import { describe, expect, it } from "vitest";
import { initialsOfReport } from "../../src";
import { INITIALS, NAMES, playing } from "./harness";

/** Ana found Breaking Bad and typed "big bird", which didn't count; the round is revealed. */
function revealed() {
  const sim = playing();
  sim.find("p1", NAMES.breakingBad);
  sim.act({ type: "not-counted", playerId: "p1", text: "big bird", receivedAt: sim.t });
  sim.endRound();
  return sim;
}

describe("a report from the reveal", () => {
  it("is about the revealed round's initials when it is of the player's own entry", () => {
    const sim = revealed();
    expect(initialsOfReport(sim.s, "p1", { kind: "should_count", text: "big bird" })).toBe(INITIALS[0]);
    expect(initialsOfReport(sim.s, "p1", { kind: "should_not_count", text: "Breaking Bad" })).toBe(INITIALS[0]);
  });

  it("is taken from nobody else: a name or text the player didn't have is no report", () => {
    const sim = revealed();
    expect(initialsOfReport(sim.s, "p2", { kind: "should_count", text: "big bird" })).toBeNull();
    expect(initialsOfReport(sim.s, "p2", { kind: "should_not_count", text: "Breaking Bad" })).toBeNull();
    expect(initialsOfReport(sim.s, "p1", { kind: "should_count", text: "Breaking Bad" })).toBeNull();
    expect(initialsOfReport(sim.s, "p1", { kind: "should_not_count", text: "big bird" })).toBeNull();
  });

  it("is made only in the reveal: never while the round is played, nor once the game moved on", () => {
    const sim = playing();
    sim.find("p1", NAMES.breakingBad);
    expect(initialsOfReport(sim.s, "p1", { kind: "should_not_count", text: "Breaking Bad" })).toBeNull();
    sim.endRound();
    sim.endReveal();
    expect(initialsOfReport(sim.s, "p1", { kind: "should_not_count", text: "Breaking Bad" })).toBeNull();
  });
});
