// Race: everyone in a room plays the same endless sequence of puzzles for a fixed time; most solved wins.
// The server owns the clock and the answers; this file is the shared rulebook.
import { CONFIG } from "./config";
import { containsBlocked } from "./moderation";
import { PACKS } from "./packs";
import { mulberry32, shuffle } from "./random";
import type { Item, PackId } from "./types";

export const RACE = {
  DURATIONS: [60_000, 120_000, 180_000] as readonly number[],
  DEFAULT_MS: 120_000,
  /** Guesses sent this long after time's up still count (network lag). */
  GRACE_MS: 2_000,
} as const;

/** Points for a solve at a stage: earlier is worth more, like Party mode. */
export const racePoints = (stage: number) => CONFIG.STAGE_POINTS[stage] ?? 100;

const pools = new Map<string, readonly Item[]>();

/** The puzzles a race draws from, in a fixed (id) order so every player gets the same sequence. */
export function racePool(packs: PackId[], family: boolean): readonly Item[] {
  const key = packs.join(",") + family;
  let pool = pools.get(key);
  if (!pool) {
    pool = packs
      .flatMap((id) => PACKS[id]?.items ?? [])
      .filter((i) => !family || !containsBlocked(i.text))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    pools.set(key, pool);
  }
  return pool;
}

/** The puzzle at `index`; `pool` must come from `racePool`. Endless: each pass over the pool is shuffled anew. */
export function raceItem(pool: readonly Item[], seed: number, index: number): Item {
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
