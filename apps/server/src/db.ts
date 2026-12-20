// Schema lives in migrations/, applied by `wrangler d1 migrations apply` before the Worker deploys (#26).

/**
 * A Daily's ranking (solved first, fewest attempts, fastest), as SQL on the daily_results alias `t`. These are the
 * daily_results_rank index's expressions (migrations/0011): a query must spell them the same for the index to
 * serve its order, so every query takes them from here.
 */
export const RANK = {
  unsolved: (t: string) => `${t}.solved_at IS NULL`,
  attempts: (t: string) => `json_array_length(${t}.attempts)`,
  ms: (t: string) => `COALESCE(${t}.solved_at, ${t}.failed_at) - ${t}.started_at`,
  order: (t: string) => `${RANK.unsolved(t)}, ${RANK.attempts(t)}, ${RANK.ms(t)}`,
};

/** The game is over: solved or out of attempts. */
export const finished = (t: string) => `COALESCE(${t}.solved_at, ${t}.failed_at) IS NOT NULL`;

export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };

/**
 * How everyone did on one Daily, counted from its finished games (one row per account, so it can't drift from them;
 * #93 replaced the daily_stats counter). Solved after n attempts counts in s<n-1>. The daily_results_rank index
 * answers it without reading the rows.
 */
export const dailyStatsQuery = (db: D1Database, puzzleId: string) =>
  db
    .prepare(`SELECT r.solved_at IS NOT NULL AS solved, ${RANK.attempts("r")} AS guesses, COUNT(*) AS n FROM daily_results r WHERE r.puzzle_id = ? AND ${finished("r")} GROUP BY 1, 2`)
    .bind(puzzleId);

export function toDailyStats(rows: { solved: number; guesses: number; n: number }[]): DailyStats {
  const stats: DailyStats = { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0, failed: 0 };
  for (const r of rows) {
    if (!r.solved) stats.failed += r.n;
    else if (r.guesses >= 1 && r.guesses <= 5) stats[`s${r.guesses - 1}` as keyof DailyStats] += r.n;
  }
  return stats;
}

/** Per isolate, per Daily: the same for every player, so 60 s old is fine. This isolate's own finishes refresh it. */
const STATS_TTL_MS = 60_000;
const statsCache = new Map<string, { at: number; stats: DailyStats }>();

export function rememberDailyStats(puzzleId: string, stats: DailyStats) {
  statsCache.delete(puzzleId);
  statsCache.set(puzzleId, { at: Date.now(), stats });
  if (statsCache.size > 64) statsCache.delete(statsCache.keys().next().value!);
}

export async function getDailyStats(db: D1Database, puzzleId: string): Promise<DailyStats> {
  const hit = statsCache.get(puzzleId);
  if (hit && Date.now() - hit.at < STATS_TTL_MS) return hit.stats;
  const { results } = await dailyStatsQuery(db, puzzleId).all<{ solved: number; guesses: number; n: number }>();
  const stats = toDailyStats(results ?? []);
  rememberDailyStats(puzzleId, stats);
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
