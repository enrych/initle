// Schema lives in migrations/, applied by `wrangler d1 migrations apply` before the Worker deploys (#26).

const STAGE_COLUMNS = ["s0", "s1", "s2", "s3", "s4"] as const;

export async function recordDaily(db: D1Database, day: number, stage: number | null) {
  const col = stage === null ? "failed" : STAGE_COLUMNS[stage];
  if (!col) return;
  await db
    .prepare(`INSERT INTO daily_stats (day, ${col}) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET ${col} = ${col} + 1`)
    .bind(day)
    .run();
}

export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };

export async function getDailyStats(db: D1Database, day: number): Promise<DailyStats> {
  const row = await db.prepare("SELECT s0, s1, s2, s3, s4, failed FROM daily_stats WHERE day = ?").bind(day).first<DailyStats>();
  return row ?? { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0, failed: 0 };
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
