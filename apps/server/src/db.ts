import { uuidv7 } from "@initle/core";
import initSql from "../migrations/0001_init.sql";
import socialSql from "../migrations/0002_social.sql";
import googleSql from "../migrations/0003_google.sql";
import identitiesSql from "../migrations/0004_identities.sql";
import playWithFriendsSql from "../migrations/0006_play_with_friends.sql";

/**
 * The Worker creates its own tables (idempotent CREATE ... IF NOT EXISTS), once per isolate.
 * No separate migration step is needed in any deploy pipeline, including Cloudflare Workers Builds.
 */
const STATEMENTS = `${initSql};\n${socialSql};\n${googleSql};\n${identitiesSql};\n${playWithFriendsSql}`
  .replace(/--.*$/gm, "") // comments first, so a ";" inside one can't split a statement
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);
let schemaReady: Promise<void> | null = null;

const BACKFILL_BATCH = 500;

/**
 * Accounts (#44): every player gets a private, permanent `account_id` (UUIDv7). ALTER TABLE ... ADD COLUMN
 * can't say IF NOT EXISTS, so the column is added in code, only when missing. Players from before get one,
 * a batch at a time, only where it is still NULL (safe to run again or in parallel). Links between tables
 * stay on players.id for now.
 */
async function migrateAccounts(db: D1Database) {
  await addColumn(db, "players", "account_id TEXT");
  await db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS players_account ON players(account_id)").run();
  for (;;) {
    const { results } = await db.prepare(`SELECT id FROM players WHERE account_id IS NULL LIMIT ${BACKFILL_BATCH}`).all<{ id: string }>();
    if (!results?.length) return;
    await db.batch(results.map((r) => db.prepare("UPDATE players SET account_id = ? WHERE id = ? AND account_id IS NULL").bind(uuidv7(), r.id)));
    if (results.length < BACKFILL_BATCH) return;
  }
}

/** ALTER TABLE ... ADD COLUMN, only when the column is missing (it can't say IF NOT EXISTS). Safe to run in parallel. */
async function addColumn(db: D1Database, table: string, column: string) {
  const name = column.split(" ")[0];
  const has = async () => ((await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results ?? []).some((c) => c.name === name);
  if (await has()) return;
  try {
    await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${column}`).run();
  } catch (e) {
    if (!(await has())) throw e; // another isolate added it first: fine
  }
}

/**
 * The Daily as the server keeps it (#50): daily_results also holds the words found so far (`locked`, a JSON array
 * of word indexes) and the guesses typed (`attempts`, a JSON array of { guess, newlyLocked }). NULL in older rows.
 */
async function migrateDailyState(db: D1Database) {
  await addColumn(db, "daily_results", "locked TEXT");
  await addColumn(db, "daily_results", "attempts TEXT");
}

export function ensureSchema(db: D1Database): Promise<void> {
  schemaReady ??= db
    .batch(STATEMENTS.map((sql) => db.prepare(sql)))
    .then(() => migrateAccounts(db))
    .then(() => migrateDailyState(db))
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
