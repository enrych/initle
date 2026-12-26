import { CONFIG, type Timers } from "../config";
import type { Phase, Room, RoundType, Settings } from "../types";

/** The phase every room waits in between games, whatever it plays. */
export const LOBBY_PHASE = "lobby" satisfies Phase;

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

/** Room timer lengths for one reduce call. The test time scale divides every timer; it is 1 in production. */
export type PhaseClock = {
  /** `ms` of room time, as it runs under the test time scale. */
  length(ms: number): number;
  /** The moment `ms` of room time after `from`. */
  after(from: number, ms: number): number;
};

/**
 * `timeScale` comes only from the Worker's TEST_TIME_SCALE, never from a client. Anything but a finite number of at
 * least 1 means real time.
 */
export function phaseClock(timeScale: number | undefined): PhaseClock {
  const scale = timeScale !== undefined && Number.isFinite(timeScale) && timeScale >= 1 ? timeScale : 1;
  const length = (ms: number) => Math.round(ms / scale);
  return { length, after: (from, ms) => from + length(ms) };
}

/**
 * When the room's current phase ends, from `from`: null for a phase without a timer, and for one the host's speed
 * times when the room plays without timers.
 */
export function phaseDeadline(room: Room, from: number, clock: PhaseClock): number | null {
  if (isTimedBySetting(room.phase) && room.settings.speed === "untimed") return null;
  const ms = phaseDurationMs(room.phase, room.settings, room.round);
  return ms === 0 ? null : clock.after(from, ms);
}

/** The timer setting for the current phase, in ms; null for a phase the setting doesn't time. */
export function phaseTimerMs(room: Room): number | null {
  const timer = timerOf(room.phase);
  return timer === null ? null : room.settings.timers[timer];
}
