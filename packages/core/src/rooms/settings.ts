// What the host picks for a game of rounds.
import { DEFAULT_LEVELS, type DifficultyLevel } from "../names/levels";

export const ROUND_COUNT = { MIN: 3, MAX: 10 } as const;

export const ROUND_LENGTHS_MS = [60_000, 90_000, 120_000] as const;
export type RoundLengthMs = (typeof ROUND_LENGTHS_MS)[number];

/** `levels`: the difficulty levels each round's initials are drawn from. */
export type RoundsSettings = { roundCount: number; roundMs: RoundLengthMs; levels: DifficultyLevel[] };

export const DEFAULT_ROUNDS_SETTINGS: RoundsSettings = { roundCount: 5, roundMs: 90_000, levels: [...DEFAULT_LEVELS] };
