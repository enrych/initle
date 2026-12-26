// The rounds game's rules as one pure function. Seats, hosting, pausing and invites are the room's own handlers,
// shared with every game; the rest belong to this game.
import { answerInvite, inviteFriends } from "../room/invites";
import { pauseByHost, resumeTimerByHost } from "../room/pause";
import { handOverHost, leaveSeat } from "../room/seating";
import { buildReducer } from "../room-state/action-handler";
import { changeSettings, createRoom, playAgain, startGame } from "./lobby";
import type { RoundsAction, RoundsEvent, RoundsHandler, RoundsRoom } from "./room";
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
  resume: resumeTimerByHost,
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
 * Apply `action` at `now`. `prev` is never changed: an unchanged or refused action returns `prev` itself.
 * `timeScale` (tests only, from the Worker's TEST_TIME_SCALE; never from a client) divides the round and reveal
 * timers. Settings keep their real lengths.
 */
export const reduceRounds = buildReducer<RoundsRoom, RoundsAction, RoundsEvent>(HANDLERS);
