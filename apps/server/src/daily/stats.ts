// How everyone did on one Daily, counted from its finished games (one row per account, so it can't drift from them).
import { CONFIG } from "@initle/core";
import { TtlCache } from "../platform/ttl-cache";
import { RANK, finished } from "./ranking";

export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };
export type DailyStatsRow = { solved: number; guesses: number; n: number };

/** The same for every player, so 60 s old is fine; this isolate's own finishes refresh it. */
const statsCache = new TtlCache<string, DailyStats>({ ttlMs: 60_000, maxEntries: 64 });

/** Solved after n attempts counts in s<n-1>. The daily_results_rank index answers it without reading the rows. */
export const dailyStatsQuery = (db: D1Database, puzzleId: string) =>
  db
    .prepare(`SELECT r.solved_at IS NOT NULL AS solved, ${RANK.attempts("r")} AS guesses, COUNT(*) AS n FROM daily_results r WHERE r.puzzle_id = ? AND ${finished("r")} GROUP BY 1, 2`)
    .bind(puzzleId);

export function toDailyStats(rows: DailyStatsRow[]): DailyStats {
  const stats: DailyStats = { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0, failed: 0 };
  for (const r of rows) {
    if (!r.solved) stats.failed += r.n;
    else if (r.guesses >= 1 && r.guesses <= CONFIG.STAGES) stats[`s${r.guesses - 1}` as keyof DailyStats] += r.n;
  }
  return stats;
}

export function rememberDailyStats(puzzleId: string, stats: DailyStats): void {
  statsCache.set(puzzleId, stats);
}

export function getDailyStats(db: D1Database, puzzleId: string): Promise<DailyStats> {
  return statsCache.getOrLoad(puzzleId, async () => toDailyStats((await dailyStatsQuery(db, puzzleId).all<DailyStatsRow>()).results ?? []));
}

/** The stats, or null when they can't be read (the game's answer doesn't wait on them). */
export const getDailyStatsOrNull = (db: D1Database, puzzleId: string) =>
  getDailyStats(db, puzzleId).catch((e) => {
    console.warn("Daily stats unavailable:", e);
    return null;
  });
