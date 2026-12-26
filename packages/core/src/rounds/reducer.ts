// The room's rules as one pure function. Seats, hosting, pausing and invites are the room's own handlers (room/);
// the rest belong to the game.
import { answerInvite, inviteFriends } from "../room/invites";
import { pauseByHost, resumeByHost } from "../room/pause";
import { phaseClock } from "../room/phase-clock";
import { handOverHost, leaveSeat } from "../room/seats";
import { changeSettings, createRoom, playAgain, startGame } from "./lobby";
import type { RoundsAction, RoundsHandler, RoundsResult, RoundsRoom } from "./room";
import { endByHost, endRound, nextByHost, recordFind, recordNotCounted, tick } from "./round";
import { joinRoom, kickPlayer } from "./seats";

const HANDLERS: { [T in RoundsAction["type"]]: RoundsHandler<T> } = {
  create: createRoom,
  join: joinRoom,
  invite: inviteFriends,
  "invite-status": answerInvite,
  leave: leaveSeat,
  settings: changeSettings,
  pause: pauseByHost,
  resume: resumeByHost,
  next: nextByHost,
  end: endByHost,
  host: handOverHost,
  start: startGame,
  find: recordFind,
  "not-counted": recordNotCounted,
  "round-end": endRound,
  kick: kickPlayer,
  again: playAgain,
  tick,
};

/**
 * Apply `action` at `now`. `prev` is never changed: its handler gets a copy to change, and an unchanged or refused
 * action returns `prev` itself. `timeScale` (tests only, from the Worker's TEST_TIME_SCALE; never from a client)
 * divides the round and reveal timers. Settings keep their real lengths.
 */
export function reduceRounds(prev: RoundsRoom, action: RoundsAction, now: number, opts: { timeScale?: number } = {}): RoundsResult {
  const handler = HANDLERS[action.type] as RoundsHandler<RoundsAction["type"]> | undefined;
  if (!handler) throw new Error(`reduce: unknown action ${String(action.type)}`);
  return handler({ prev, room: structuredClone(prev), action, now, clock: phaseClock(opts.timeScale) });
}
