// Schema lives in migrations/, applied by `wrangler d1 migrations apply` before the Worker deploys (#26).

export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };

/**
 * How everyone did on one Daily, counted from its finished games (one row per account, so it can't drift from them;
 * #93 replaced the daily_stats counter). Solved after n guesses counts in s<n-1>. The daily_results_rank index
 * (day, done, solved, guesses) answers it without reading the rows.
 */
export const dailyStatsQuery = (db: D1Database, day: number) =>
  db.prepare("SELECT solved, guesses, COUNT(*) AS n FROM daily_results WHERE day = ? AND done = 1 GROUP BY solved, guesses").bind(day);

export function toDailyStats(rows: { solved: number; guesses: number; n: number }[]): DailyStats {
  const stats: DailyStats = { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0, failed: 0 };
  for (const r of rows) {
    if (!r.solved) stats.failed += r.n;
    else if (r.guesses >= 1 && r.guesses <= 5) stats[`s${r.guesses - 1}` as keyof DailyStats] += r.n;
  }
  return stats;
}

/** Per isolate, per day: the same for every player, so 60 s old is fine. This isolate's own finishes refresh it. */
const STATS_TTL_MS = 60_000;
const statsCache = new Map<number, { at: number; stats: DailyStats }>();

export function rememberDailyStats(day: number, stats: DailyStats) {
  statsCache.delete(day);
  statsCache.set(day, { at: Date.now(), stats });
  if (statsCache.size > 64) statsCache.delete(statsCache.keys().next().value!);
}

export async function getDailyStats(db: D1Database, day: number): Promise<DailyStats> {
  const hit = statsCache.get(day);
  if (hit && Date.now() - hit.at < STATS_TTL_MS) return hit.stats;
  const { results } = await dailyStatsQuery(db, day).all<{ solved: number; guesses: number; n: number }>();
  const stats = toDailyStats(results ?? []);
  rememberDailyStats(day, stats);
  return stats;
}

export async function recordGame(
  db: D1Database,
  g: { code: string; players: number; rounds: number; plan: string; packs: string; durationMs: number },
) {
  await db
    .prepare("INSERT INTO games (code, players, rounds, plan, packs, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(g.code, g.players, g.rounds, g.plan, g.packs, g.durationMs, Date.now())
    .run();
}
