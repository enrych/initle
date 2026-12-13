import initSql from "../migrations/0001_init.sql";
import socialSql from "../migrations/0002_social.sql";
import googleSql from "../migrations/0003_google.sql";
import identitiesSql from "../migrations/0004_identities.sql";
import faceoffsSql from "../migrations/0005_faceoffs.sql";
import playWithFriendsSql from "../migrations/0006_play_with_friends.sql";

/**
 * The Worker creates its own tables (idempotent CREATE ... IF NOT EXISTS), once per isolate.
 * No separate migration step is needed in any deploy pipeline, including Cloudflare Workers Builds.
 */
const STATEMENTS = `${initSql};\n${socialSql};\n${googleSql};\n${identitiesSql};\n${faceoffsSql};\n${playWithFriendsSql}`
  .replace(/--.*$/gm, "") // comments first, so a ";" inside one can't split a statement
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
let schemaReady: Promise<void> | null = null;

export function ensureSchema(db: D1Database): Promise<void> {
  schemaReady ??= db
    .batch(STATEMENTS.map((sql) => db.prepare(sql)))
    .then(() => undefined)
    .catch((e) => {
      schemaReady = null; // retry on the next request
      throw e;
    });
  return schemaReady;
}

const STAGE_COLUMNS = ["s0", "s1", "s2", "s3", "s4"] as const;

export async function recordDaily(db: D1Database, day: number, stage: number | null) {
  await ensureSchema(db);
  const col = stage === null ? "failed" : STAGE_COLUMNS[stage];
  if (!col) return;
  await db
    .prepare(`INSERT INTO daily_stats (day, ${col}) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET ${col} = ${col} + 1`)
    .bind(day)
    .run();
}

export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };

export async function getDailyStats(db: D1Database, day: number): Promise<DailyStats> {
  await ensureSchema(db);
  const row = await db.prepare("SELECT s0, s1, s2, s3, s4, failed FROM daily_stats WHERE day = ?").bind(day).first<DailyStats>();
  return row ?? { s0: 0, s1: 0, s2: 0, s3: 0, s4: 0, failed: 0 };
}

export async function recordGame(
  db: D1Database,
  g: { code: string; players: number; rounds: number; plan: string; packs: string; durationMs: number },
) {
  await ensureSchema(db);
  await db
    .prepare("INSERT INTO games (code, players, rounds, plan, packs, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(g.code, g.players, g.rounds, g.plan, g.packs, g.durationMs, Date.now())
    .run();
}
