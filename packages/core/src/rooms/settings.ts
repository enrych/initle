// What the host picks for a game of rounds.
import { type LettersRange, PICKABLE_LETTERS } from "../names/letters";

export const ROUND_COUNT = { MIN: 3, MAX: 10 } as const;

export const ROUND_LENGTHS_MS = [60_000, 90_000, 120_000] as const;
export type RoundLengthMs = (typeof ROUND_LENGTHS_MS)[number];

/** `letters`: how many letters each round's initials may have. */
export type RoundsSettings = { roundCount: number; roundMs: RoundLengthMs; letters: LettersRange };

export const DEFAULT_ROUNDS_SETTINGS: RoundsSettings = { roundCount: 5, roundMs: 90_000, letters: PICKABLE_LETTERS };
