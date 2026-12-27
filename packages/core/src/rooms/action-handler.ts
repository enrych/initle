import { CONFIG } from "../config";
import type { PhaseClock } from "./phase-clock";
import type { ErrorCode, ReduceResult, RoomAction, RoomBase } from "./types";

export type RoomActionOf<T extends RoomAction["type"]> = Extract<RoomAction, { type: T }>;

/** What every action handler gets: the room before (`prev`), a copy it may change (`room`), and the request's clock. */
export type ActionContext<A, R> = {
  prev: R;
  room: R;
  action: A;
  now: number;
  clock: PhaseClock;
};

/** A handler of the room's own mechanics: it reads only what a room keeps besides its game, so it never names the game. */
export type RoomActionHandler<T extends RoomAction["type"]> = <R extends RoomBase>(context: ActionContext<RoomActionOf<T>, R>) => ReduceResult<R, never>;

/** The action is refused: the room stays as it was and only `to` hears why. */
export function rejected<R>(prev: R, to: string | null, code: ErrorCode, message: string): ReduceResult<R, never> {
  return { state: prev, events: [], error: { to, code, message } };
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
