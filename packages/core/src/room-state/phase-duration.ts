import { CONFIG } from "../config";
import type { Phase, RoundType, Settings } from "../types";

/** What of the current round a phase's length depends on. */
export type RoundTiming = { type: RoundType; skipped: boolean };

/**
 * The full length of `phase` in ms, as the room times it; 0 for a phase without a timer (lobby, writing, final).
 * A Fake round's reveal stays up longer: there are options and votes to read.
 */
export function phaseDurationMs(phase: Phase, settings: Settings, round: RoundTiming | null): number {
  switch (phase) {
    case "intro":
      return CONFIG.INTRO_MS;
    case "play":
      return settings.timers.stageMs;
    case "vote":
      return settings.timers.voteMs;
    case "reveal":
      return round?.type === "fake" && !round.skipped ? CONFIG.FAKE_REVEAL_MS : CONFIG.REVEAL_MS;
    case "scoreboard":
      return CONFIG.SCOREBOARD_MS;
    case "race":
      return settings.raceMs;
    default:
      return 0;
  }
}
