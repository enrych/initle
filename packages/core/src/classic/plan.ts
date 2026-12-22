import { isMidGame } from "../room-state/phases";
import type { Room, RoundType } from "../types";

export type RoundTypes = { crack: boolean; fake: boolean };

/** Decide the round types: alternate through the enabled types (Crack → Fake). */
export function buildPlan(rounds: number, types: RoundTypes): RoundType[] {
  const cycle: RoundType[] = (["crack", "fake"] as const).filter((type) => types[type]);
  if (cycle.length === 0) cycle.push("crack");
  return Array.from({ length: rounds }, (_, i) => cycle[i % cycle.length]!);
}

/** The game's plan: the rounds asked for, as many as the puzzle pool can cover. */
export function planGame(room: Room): RoundType[] {
  return fitToPool(buildPlan(room.settings.rounds, roundTypesOf(room)), room.pool.length);
}

/**
 * After settings change mid-game, recompute the rounds still to come. Played rounds stay as they were, so the round
 * count never drops below them.
 */
export function replanRemainingRounds(room: Room): void {
  if (!isMidGame(room.phase)) return;
  const played = room.round ? room.round.index + 1 : 0;
  room.settings.rounds = Math.max(room.settings.rounds, played);
  const remaining = fitToPool(buildPlan(room.settings.rounds - played, roundTypesOf(room)), room.pool.length);
  room.plan = [...room.plan.slice(0, played), ...remaining];
}

const roundTypesOf = (room: Room): RoundTypes => ({ crack: room.settings.crack, fake: room.settings.fake });

/** Drop the rounds the remaining puzzle pool can't cover. */
const fitToPool = (plan: RoundType[], poolSize: number): RoundType[] => plan.slice(0, poolSize);
