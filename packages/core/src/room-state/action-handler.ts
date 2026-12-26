import { CONFIG } from "../config";
import type { Action, ErrorCode, ReduceResult, Room, RoomAction, RoomBase } from "../types";
import { type PhaseClock, phaseClock } from "./phases";

export type ActionOf<T extends Action["type"]> = Extract<Action, { type: T }>;

export type RoomActionOf<T extends RoomAction["type"]> = Extract<RoomAction, { type: T }>;

/** What every action handler gets: the room before (`prev`), a copy it may change (`room`), and the request's clock. */
export type ActionContext<A = Action, R = Room> = {
  prev: R;
  room: R;
  action: A;
  now: number;
  clock: PhaseClock;
};

export type ActionHandler<T extends Action["type"]> = (context: ActionContext<ActionOf<T>>) => ReduceResult;

/** A handler that works the same in every room, whatever game it plays. */
export type RoomActionHandler<T extends RoomAction["type"]> = <R extends RoomBase>(context: ActionContext<RoomActionOf<T>, R>) => ReduceResult<R, never>;

/** One handler per action type of a game. */
type ActionHandlers<R, A extends { type: string }, E> = {
  [T in A["type"]]: (context: ActionContext<Extract<A, { type: T }>, R>) => ReduceResult<R, E>;
};

/**
 * A game's rules as one pure function, from its handler per action type. Each handler gets a copy of the room to
 * change, so `prev` is never changed. `timeScale` (tests only, from the Worker's TEST_TIME_SCALE; never from a client)
 * divides every room timer.
 */
export function buildReducer<R, A extends { type: string }, E>(handlers: ActionHandlers<R, A, E>) {
  return (prev: R, action: A, now: number, opts: { timeScale?: number } = {}): ReduceResult<R, E> => {
    const handler = handlers[action.type as A["type"]] as ((context: ActionContext<A, R>) => ReduceResult<R, E>) | undefined;
    if (!handler) throw new Error(`reduce: unknown action ${String(action.type)}`);
    return handler({ prev, room: structuredClone(prev), action, now, clock: phaseClock(opts.timeScale) });
  };
}

/** The action is refused: the room stays as it was and only `to` hears why. */
export function rejected<R>(prev: R, to: string | null, code: ErrorCode, message: string): ReduceResult<R, never> {
  return { state: prev, events: [], error: { to, code, message } };
}

/** The action is refused, but the try still counts: the room keeps the changes made so far (its rate-limit count). */
export function refusedTry(room: Room, to: string, code: ErrorCode, message: string): ReduceResult {
  return { state: room, events: [], error: { to, code, message } };
}

/** The action had nothing to do: the same room object, so the caller can tell nothing changed. */
export function unchanged<R>(prev: R): ReduceResult<R, never> {
  return { state: prev, events: [] };
}

export function changed<R, E = never>(room: R, events: E[] = []): ReduceResult<R, E> {
  return { state: room, events };
}

export function notHost<R>(prev: R, playerId: string, what: string): ReduceResult<R, never> {
  return rejected(prev, playerId, "NOT_HOST", `Only the host can ${what}.`);
}

export function notSeated<R>(prev: R, playerId: string | null): ReduceResult<R, never> {
  return rejected(prev, playerId, "UNKNOWN_PLAYER", "Join the room first.");
}

export function notEnoughPlayers<R>(prev: R, playerId: string): ReduceResult<R, never> {
  return rejected(prev, playerId, "NOT_ENOUGH_PLAYERS", `Need at least ${CONFIG.MIN_PLAYERS} players.`);
}

export function gamePaused(prev: Room, playerId: string): ReduceResult {
  return rejected(prev, playerId, "BAD_PHASE", "The game is paused.");
}
