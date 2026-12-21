// How everyone did on one Daily, counted from its finished games (one row per account, so it can't drift from them).
import { CONFIG, type DailyStats } from "@initle/core";
import { TtlCache } from "../platform/ttl-cache";
import { RANK, finished } from "./ranking";

export type DailyStatsRow = { solved: number; guesses: number; n: number };

/** The same for every player, so 60 s old is fine; this isolate's own finishes refresh it. */
const statsCache = new TtlCache<string, DailyStats>({ ttlMs: 60_000, maxEntries: 64 });

/** Solved after n attempts counts in byStage[n - 1]. The daily_results_date_rank index answers it without reading the rows. */
export const dailyStatsQuery = (db: D1Database, date: string) =>
  db
    .prepare(`SELECT r.solved_at IS NOT NULL AS solved, ${RANK.attempts("r")} AS guesses, COUNT(*) AS n FROM daily_results r WHERE r.daily_date = ? AND ${finished("r")} GROUP BY 1, 2`)
    .bind(date);

export function toDailyStats(rows: DailyStatsRow[]): DailyStats {
  const byStage: number[] = Array(CONFIG.STAGES).fill(0);
  let failed = 0;
  for (const r of rows) {
    if (!r.solved) failed += r.n;
    else if (r.guesses >= 1 && r.guesses <= CONFIG.STAGES) byStage[r.guesses - 1]! += r.n;
  }
  return { byStage, failed };
}

export function rememberDailyStats(date: string, stats: DailyStats): void {
  statsCache.set(date, stats);
}

export function getDailyStats(db: D1Database, date: string): Promise<DailyStats> {
  return statsCache.getOrLoad(date, async () => toDailyStats((await dailyStatsQuery(db, date).all<DailyStatsRow>()).results ?? []));
}

/** The stats, or null when they can't be read (the game's answer doesn't wait on them). */
export const getDailyStatsOrNull = (db: D1Database, date: string) =>
  getDailyStats(db, date).catch((e) => {
    console.warn("Daily stats unavailable:", e);
    return null;
  });
