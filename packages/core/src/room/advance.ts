import { endIntro, endReveal, nextStageOrReveal, openVoting, startNextRound } from "../classic/rounds";
import { revealRound } from "../classic/scoring";
import { startRaceClock } from "../race/runs";
import { type ActionHandler, changed, notHost, rejected, unchanged } from "../room-state/action-handler";
import { finishGame } from "../room-state/finish";
import type { PhaseClock } from "../room-state/phase-clock";
import { isHostSkippable } from "../room-state/phases";
import type { PuzzleLookup } from "../room-state/puzzle-lookup";
import { isHost } from "../room-state/seats";
import type { Room } from "../types";

/** A backstop against a phase loop: no single call advances through more phases than this. */
const MAX_PHASES_PER_CALL = 100;

/** The alarm: move on from every phase whose deadline has passed. */
export const tick: ActionHandler<"tick"> = ({ prev, room, now, clock, puzzles }) => {
  if (room.deadline === null || now < room.deadline) return unchanged(prev);
  advanceExpiredPhases(room, now, clock, puzzles);
  return changed(room);
};

/** The host ends the current phase now (a race runs on its one clock instead). */
export const nextByHost: ActionHandler<"next"> = ({ prev, room, action, now, clock, puzzles }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "skip ahead");
  if (room.race && room.phase !== "final") return rejected(prev, action.playerId, "BAD_PHASE", "A race runs on one clock.");
  if (room.paused || !isHostSkippable(room.phase)) return unchanged(prev);
  room.deadline = now;
  advanceExpiredPhases(room, now, clock, puzzles);
  return changed(room);
};

/** Advance timed phases while their deadline has passed; each next phase starts when the last one was due to end. */
function advanceExpiredPhases(room: Room, now: number, clock: PhaseClock, puzzles: PuzzleLookup): void {
  let steps = 0;
  while (room.deadline !== null && now >= room.deadline && steps++ < MAX_PHASES_PER_CALL) {
    endPhase(room, room.deadline, clock, puzzles);
  }
}

function endPhase(room: Room, at: number, clock: PhaseClock, puzzles: PuzzleLookup): void {
  switch (room.phase) {
    case "intro":
      if (room.race) startRaceClock(room, at, clock, puzzles);
      else endIntro(room, at, clock);
      return;
    case "play":
      return nextStageOrReveal(room, at, clock);
    case "write":
      return openVoting(room, at, clock);
    case "vote":
      return revealRound(room, at, clock);
    case "reveal":
      return endReveal(room, at, clock);
    case "scoreboard":
      return startNextRound(room, at, clock);
    case "race":
      return finishGame(room);
    default:
      room.deadline = null;
  }
}
