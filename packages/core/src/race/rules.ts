// Race: everyone in a room plays the same endless sequence of puzzles for a fixed time; most solved wins.
// The server owns the clock and the answers; this file is the shared rulebook.
import { containsBlocked } from "../moderation";
import { mulberry32, shuffle } from "../random";
import { stagePoints } from "../stages";
import type { Item } from "../types";

export const RACE = {
  DURATIONS: [60_000, 120_000, 180_000] as readonly number[],
  DEFAULT_MS: 120_000,
  /** Guesses sent this long after time's up still count (network lag). */
  GRACE_MS: 2_000,
  /** Puzzles the server draws for a race; each pass over them is shuffled anew, so a race never runs dry. */
  POOL_SIZE: 120,
} as const;

/** Golden-ratio step between the shuffle seeds of successive passes over the pool. */
const PASS_SEED_STEP = 0x9e3779b1;

/** Points for a solve at a stage: earlier is worth more, like Classic. */
export const racePoints = stagePoints;

/**
 * The ids a race draws from (frozen at its start): family-safe if asked, in a fixed (id) order so every player gets
 * the same sequence.
 */
export function racePool(items: readonly Item[], family: boolean): string[] {
  return items
    .filter((item) => !family || !containsBlocked(item.text))
    .map((item) => item.id)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The puzzle (id) at `index`; `pool` must come from `racePool`. Endless: each pass over the pool is shuffled anew. */
export function raceItem<T>(pool: readonly T[], seed: number, index: number): T {
  const size = pool.length;
  const pass = Math.floor(index / size);
  return shuffle(pool, mulberry32((seed + pass * PASS_SEED_STEP) >>> 0))[index % size]!;
}

export type RaceScore = { id: string; solved: number; points: number };

/** Most solved first, then more points; equal on both share a rank. */
export function raceRanking(scores: RaceScore[]): (RaceScore & { rank: number })[] {
  const sorted = [...scores].sort((a, b) => b.solved - a.solved || b.points - a.points);
  return sorted.map((score) => {
    const first = sorted.findIndex((other) => other.solved === score.solved && other.points === score.points);
    return { ...score, rank: first + 1 };
  });
}
