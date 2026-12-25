// How everyone did on one Daily, counted from its finished games (one row per account, so it can't drift from them).
import { CONFIG, type DailyStats } from "@initle/core";
import { alias, and, dailyResults, eq, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { RANK, finished } from "./ranking";

const results = alias(dailyResults, "r");

/** The same for every player, so 60 s old is fine; this isolate's own finishes refresh it. */
const statsCache = new TtlCache<string, DailyStats>({ ttlMs: 60_000, maxEntries: 64 });

/** Solved after n guesses counts in byStage[n - 1]. The daily_results_date_ranking index answers it without reading the rows. */
export const dailyStatsQuery = (orm: Database, date: string) =>
  orm
    .select({ solved: sql<number>`${results.solved_at} IS NOT NULL`.as("solved"), guesses: RANK.guesses(results).as("guesses"), n: sql<number>`COUNT(*)`.as("n") })
    .from(results)
    .where(and(eq(results.daily_date, date), finished(results)))
    .groupBy(sql`1`, sql`2`);

export type DailyStatsRow = Awaited<ReturnType<typeof dailyStatsQuery>>[number];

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
  return statsCache.getOrLoad(date, async () => toDailyStats(await dailyStatsQuery(database(db), date)));
}

/** The stats, or null when they can't be read (the game's answer doesn't wait on them). */
export const getDailyStatsOrNull = (db: D1Database, date: string) =>
  getDailyStats(db, date).catch((e) => {
    console.warn("Daily stats unavailable:", e);
    return null;
  });
