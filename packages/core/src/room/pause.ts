import { type RoomActionHandler, changed, notHost, unchanged } from "../room-state/action-handler";
import { isHost } from "../room-state/seats";
import type { RoomBase } from "../types";

/** A resumed timer with time left gives at least this long, so nobody resumes into an instant timeout. */
const MIN_RESUMED_MS = 1_000;

export const pauseByHost: RoomActionHandler<"pause"> = ({ prev, room, action, now }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "pause");
  if (room.paused || room.deadline === null) return unchanged(prev);
  pauseGame(room, now, false);
  return changed(room);
};

/** The host resumes a room whose game needs nothing but its phase timer back. */
export const resumeTimerByHost: RoomActionHandler<"resume"> = ({ prev, room, action, now }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "resume");
  if (!room.paused) return unchanged(prev);
  resumeTimer(room, now);
  return changed(room);
};

/** Freeze the phase timer, keeping how much it had left. `auto`: everyone left, so the next one back resumes it. */
export function pauseGame(room: RoomBase, now: number, auto: boolean): void {
  room.paused = { since: now, remaining: room.deadline === null ? null : Math.max(0, room.deadline - now), auto };
  room.deadline = null;
}

/** Unfreeze the phase timer with the time it had left. */
export function resumeTimer(room: RoomBase, now: number): void {
  const paused = room.paused;
  if (!paused) return;
  room.paused = null;
  room.deadline = paused.remaining === null ? null : resumedTimerEnd(paused.remaining, now);
}

/**
 * When a timer frozen with `remaining` ms left ends, once resumed at `now`. A timer that had already run out when it
 * was frozen ends at once: resuming never reopens a phase that was over.
 */
export function resumedTimerEnd(remaining: number, now: number): number {
  return remaining === 0 ? now : now + Math.max(MIN_RESUMED_MS, remaining);
}
