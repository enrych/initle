// The room's rules as one pure function: (room, action, now) → the next room and what to tell whom. Each action type
// has one handler; the handlers live with the feature they belong to (room, Classic rounds, race).
import { castVote, hideOption, skipRound, submitFake, submitGuess } from "./classic/actions";
import { playRaceTurn } from "./race/actions";
import { nextByHost, tick } from "./room/advance";
import { answerInvite, inviteFriends } from "./room/invites";
import { pauseByHost, resumeByHost } from "./room/pause";
import { createRoom, endByHost, handOverHost, joinRoom, kickPlayer, leaveRoom, playAgain, react } from "./room/seats";
import { changeSettings } from "./room/settings";
import { startGame } from "./room/start";
import type { ActionContext, ActionHandler } from "./room-state/action-handler";
import { phaseClock } from "./room-state/phase-clock";
import type { PuzzleLookup } from "./room-state/puzzle-lookup";
import type { Action, ReduceResult, Room } from "./types";

export { buildPlan, type RoundTypes } from "./classic/plan";
export { optionDisplay } from "./classic/rounds";
export { initialRoom } from "./room-state/initial-room";
export type { PuzzleLookup } from "./room-state/puzzle-lookup";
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
 * hint stages, writing/voting, reveal, scoreboard and the race clock. Settings keep their real lengths.
 * `puzzle` looks a race's puzzles up; by default in the race's own `items`.
 */
export function reduce(prev: Room, action: Action, now: number, opts: { timeScale?: number; puzzle?: PuzzleLookup } = {}): ReduceResult {
  const handler = HANDLERS[action.type] as ActionHandler<Action["type"]> | undefined;
  if (!handler) throw new Error(`reduce: unknown action ${String(action.type)}`);
  const room = structuredClone(prev);
  const context: ActionContext = {
    prev,
    room,
    action,
    now,
    clock: phaseClock(opts.timeScale),
    puzzles: opts.puzzle ?? ((id) => room.race?.items?.find((item) => item.id === id)),
  };
  return handler(context);
}
