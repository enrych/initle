import { raceDeadline } from "../race/runs";
import { type ActionHandler, changed, notHost, unchanged } from "../room-state/action-handler";
import { type PhaseClock, phaseTimerMs } from "../room-state/phase-clock";
import { isTimedBySetting } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import type { Room } from "../types";

/** A resumed timer always gives at least this long, so nobody resumes into an instant timeout. */
const MIN_RESUMED_MS = 1_000;

export const pauseByHost: ActionHandler<"pause"> = ({ prev, room, action, now }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "pause");
  if (room.paused || room.deadline === null) return unchanged(prev);
  pauseGame(room, now, false);
  return changed(room);
};

export const resumeByHost: ActionHandler<"resume"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "resume");
  if (!room.paused) return unchanged(prev);
  resumeGame(room, now, clock);
  return changed(room);
};

/** Freeze the phase timer, keeping how much it had left. `auto`: everyone left, so the next one back resumes it. */
export function pauseGame(room: Room, now: number, auto: boolean): void {
  room.paused = { since: now, remaining: room.deadline === null ? null : Math.max(0, room.deadline - now), auto };
  room.deadline = null;
}

export function resumeGame(room: Room, now: number, clock: PhaseClock): void {
  const paused = room.paused;
  if (!paused) return;
  room.paused = null;
  room.deadline = resumedDeadline(room, paused.remaining, now, clock);
  const pausedFor = now - paused.since;
  // Keep "solve speed" fair: the pause doesn't count as thinking time.
  if (room.round) room.round.startedAt += pausedFor;
  // Race: the total clock stops while paused.
  if (room.race) {
    room.race.endsAt += pausedFor;
    if (room.phase === "race") room.deadline = raceDeadline(room.race, clock);
  }
}

/** The timer setting may have changed while paused: the current setting wins. */
function resumedDeadline(room: Room, remaining: number | null, now: number, clock: PhaseClock): number | null {
  const timedBySetting = isTimedBySetting(room.phase);
  if (timedBySetting && room.settings.speed === "untimed") return null;
  if (remaining !== null) return now + Math.max(MIN_RESUMED_MS, remaining);
  if (timedBySetting) return clock.after(now, phaseTimerMs(room)!);
  return room.deadline;
}
