import type { Timers } from "../config";
import type { Phase } from "../types";

/** Phases timed by the host's speed setting. Writing fakes is never timed: it ends when everyone has written. */
const PHASE_TIMERS: Partial<Record<Phase, keyof Timers>> = { play: "stageMs", vote: "voteMs" };

/** Phases the host's Next can cut short. */
const HOST_SKIPPABLE: readonly Phase[] = ["intro", "play", "write", "vote", "reveal", "scoreboard"];

/** Phases of a Classic round before its answer is shown. */
const ROUND_LIVE: readonly Phase[] = ["intro", "play", "write", "vote"];

/** Phases that show the answer and the scores. */
const ROUND_REVEALED: readonly Phase[] = ["reveal", "scoreboard", "final"];

export function timerOf(phase: Phase): keyof Timers | null {
  return PHASE_TIMERS[phase] ?? null;
}

export const isTimedBySetting = (phase: Phase): boolean => timerOf(phase) !== null;

export const isHostSkippable = (phase: Phase): boolean => HOST_SKIPPABLE.includes(phase);

export const isRoundLive = (phase: Phase): boolean => ROUND_LIVE.includes(phase);

export const isRoundRevealed = (phase: Phase): boolean => ROUND_REVEALED.includes(phase);

/** A game is under way: not waiting in the lobby and not over. */
export const isMidGame = (phase: Phase): boolean => phase !== "lobby" && phase !== "final";
