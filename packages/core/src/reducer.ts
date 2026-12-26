// The room's rules as one pure function: (room, action, now) → the next room and what to tell whom. Each action type
// has one handler; the handlers live with the feature they belong to (room, Classic rounds, race).
import { castVote, hideOption, skipRound, submitFake, submitGuess } from "./classic/actions";
import { playRaceTurn } from "./race/actions";
import { nextByHost, tick } from "./room/advance";
import { answerInvite, inviteFriends } from "./room/invites";
import { pauseByHost } from "./room/pause";
import { resumeByHost } from "./room/resume";
import { handOverHost } from "./room/seating";
import { createRoom, endByHost, joinRoom, kickPlayer, leaveRoom, playAgain, react } from "./room/seats";
import { changeSettings } from "./room/settings";
import { startGame } from "./room/start";
import { type ActionHandler, buildReducer } from "./room-state/action-handler";
import type { Action, GameEvent, Room } from "./types";

export { buildPlan, type RoundTypes } from "./classic/plan";
export { optionDisplay } from "./classic/rounds";
export { initialRoom } from "./room-state/room";
export { connectedIds } from "./room-state/seats";

const HANDLERS: { [T in Action["type"]]: ActionHandler<T> } = {
  create: createRoom,
  join: joinRoom,
  invite: inviteFriends,
  "invite-status": answerInvite,
  leave: leaveRoom,
  settings: changeSettings,
  pause: pauseByHost,
  resume: resumeByHost,
  next: nextByHost,
  end: endByHost,
  host: handOverHost,
  start: startGame,
  guess: submitGuess,
  fake: submitFake,
  vote: castVote,
  react,
  hide: hideOption,
  skip: skipRound,
  kick: kickPlayer,
  race: playRaceTurn,
  again: playAgain,
  tick,
};

/**
 * Apply `action` at `now`. `prev` is never changed: an unchanged or refused action returns `prev` itself.
 * `timeScale` (tests only, from the Worker's TEST_TIME_SCALE; never from a client) divides every room timer: intro,
 * hint stages, voting, reveal, scoreboard and the race clock. Settings keep their real lengths.
 */
export const reduce = buildReducer<Room, Action, GameEvent>(HANDLERS);
