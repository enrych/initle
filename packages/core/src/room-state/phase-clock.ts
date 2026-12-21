import type { Room } from "../types";
import { phaseDurationMs } from "./phase-duration";
import { isTimedBySetting, timerOf } from "./phases";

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
