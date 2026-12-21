import type { Action, ErrorCode, GameEvent, ReduceResult, Room } from "../types";
import type { PhaseClock } from "./phase-clock";

export type ActionOf<T extends Action["type"]> = Extract<Action, { type: T }>;

/** What every action handler gets: the room before (`prev`), a copy it may change (`room`), and the request's clock. */
export type ActionContext<A extends Action = Action> = {
  prev: Room;
  room: Room;
  action: A;
  now: number;
  clock: PhaseClock;
};

export type ActionHandler<T extends Action["type"]> = (context: ActionContext<ActionOf<T>>) => ReduceResult;

/** The action is refused: the room stays as it was and only `to` hears why. */
export function rejected(prev: Room, to: string | null, code: ErrorCode, message: string): ReduceResult {
  return { state: prev, events: [], error: { to, code, message } };
}

/** The action is refused, but the try still counts: the room keeps the changes made so far (its rate-limit count). */
export function refusedTry(room: Room, to: string, code: ErrorCode, message: string): ReduceResult {
  return { state: room, events: [], error: { to, code, message } };
}

/** The action had nothing to do: the same room object, so the caller can tell nothing changed. */
export function unchanged(prev: Room): ReduceResult {
  return { state: prev, events: [] };
}

export function changed(room: Room, events: GameEvent[] = []): ReduceResult {
  return { state: room, events };
}

export function notHost(prev: Room, playerId: string, what: string): ReduceResult {
  return rejected(prev, playerId, "NOT_HOST", `Only the host can ${what}.`);
}

export function notSeated(prev: Room, playerId: string | null): ReduceResult {
  return rejected(prev, playerId, "UNKNOWN_PLAYER", "Join the room first.");
}

export function gamePaused(prev: Room, playerId: string): ReduceResult {
  return rejected(prev, playerId, "BAD_PHASE", "The game is paused.");
}
