import { describe, expect, it } from "vitest";
import { CONFIG, initialRoom, phaseDurationMs } from "../src";

describe("phaseDurationMs", () => {
  const settings = initialRoom("ABCD").settings;

  it("times play and voting by the host's speed, the rest by the game's rules", () => {
    expect(phaseDurationMs("play", settings, null)).toBe(settings.timers.stageMs);
    expect(phaseDurationMs("vote", settings, null)).toBe(settings.timers.voteMs);
    expect(phaseDurationMs("intro", settings, null)).toBe(CONFIG.INTRO_MS);
    expect(phaseDurationMs("scoreboard", settings, null)).toBe(CONFIG.SCOREBOARD_MS);
    expect(phaseDurationMs("race", settings, null)).toBe(settings.raceMs);
  });

  it("keeps a played Fake round's reveal up longer, not a skipped one's", () => {
    expect(phaseDurationMs("reveal", settings, { type: "fake", skipped: false })).toBe(CONFIG.FAKE_REVEAL_MS);
    expect(phaseDurationMs("reveal", settings, { type: "fake", skipped: true })).toBe(CONFIG.REVEAL_MS);
    expect(phaseDurationMs("reveal", settings, { type: "crack", skipped: false })).toBe(CONFIG.REVEAL_MS);
  });

  it("is 0 for the phases without a timer", () => {
    for (const phase of ["lobby", "write", "final"] as const) expect(phaseDurationMs(phase, settings, null)).toBe(0);
  });
});
