// Race: everyone in a room plays the same endless sequence of puzzles for a fixed time; most solved wins.
// The server owns the clock and the answers; this file is the shared rulebook.
import { CONFIG } from "./config";
import { mulberry32, shuffle } from "./random";

export const RACE = {
  DURATIONS: [60_000, 120_000, 180_000] as readonly number[],
  DEFAULT_MS: 120_000,
  /** Guesses sent this long after time's up still count (network lag). */
  GRACE_MS: 2_000,
  /** Puzzles the server draws for a race (#103); each pass over them is shuffled anew, so a race never runs dry. */
  POOL_SIZE: 120,
} as const;

/** Points for a solve at a stage: earlier is worth more, like Classic. */
export const racePoints = (stage: number) => CONFIG.STAGE_POINTS[stage] ?? 100;

/** The puzzle (id) at `index`; `pool` must come from `racePool`. Endless: each pass over the pool is shuffled anew. */
export function raceItem<T>(pool: readonly T[], seed: number, index: number): T {
  const n = pool.length;
  const pass = Math.floor(index / n);
  return shuffle(pool, mulberry32((seed + pass * 0x9e3779b1) >>> 0))[index % n]!;
}

export type RaceScore = { id: string; solved: number; points: number };

/** Most solved first, then more points; equal on both share a rank. */
export function raceRanking(scores: RaceScore[]): (RaceScore & { rank: number })[] {
  const sorted = [...scores].sort((a, b) => b.solved - a.solved || b.points - a.points);
  return sorted.map((s, i) => {
    const first = sorted.findIndex((t) => t.solved === s.solved && t.points === s.points);
    return { ...s, rank: first + 1 };
  });
}
