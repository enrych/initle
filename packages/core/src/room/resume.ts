import { raceDeadline } from "../race/runs";
import { type ActionHandler, changed, notHost, unchanged } from "../room-state/action-handler";
import { type PhaseClock, isTimedBySetting, phaseTimerMs } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import type { Room } from "../types";
import { resumedTimerEnd } from "./pause";

export const resumeByHost: ActionHandler<"resume"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "resume");
  if (!room.paused) return unchanged(prev);
  resumeGame(room, now, clock);
  return changed(room);
};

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
  if (remaining !== null) return resumedTimerEnd(remaining, now);
  if (timedBySetting) return clock.after(now, phaseTimerMs(room)!);
  return room.deadline;
}
