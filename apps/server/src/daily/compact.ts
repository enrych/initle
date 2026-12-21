// Old Daily games, compacted: after COMPACT_AFTER_DAYS (wrangler.jsonc) a game's `attempts` loses the guesses
// typed and keeps, per attempt, how many words it found: [{"guess":"…","newlyLocked":2},{…}] becomes [2,0]. The array
// keeps its length, so json_array_length(attempts), the attempt count every board, the histogram and the
// daily_results_date_rank index read (ranking.ts RANK), is the same before and after: no query or index changes, and a
// compacted row ranks exactly where it did. Outcome and times (solved_at, failed_at, started_at) aren't touched, nor
// players (streaks). Only today's game is ever replayed from its guesses (results-repo.ts readGame; archive days are
// stateless), so a game this old is never read for them.
//
// Sized for the Workers Free limits (10 ms CPU, 50 subrequests, 100k D1 rows written a day for the whole account): the
// hourly cron runs at most MAX_CHUNKS statements of at most CHUNK rows each, all the work in SQL. Writes budget: a
// compacted row costs 2 rows written (the table and the rank indexes, whose json_array_length key is recomputed;
// the primary key index isn't touched), + 1 for the cursor per chunk. ≤ 500 rows a run × 24 runs = 12k rows,
// ≤ 24k + 120 writes a day: under a quarter of the Free cap, leaving the rest to the game. That keeps up with ~12k
// games a day; past that (well before 100k DAU, which the Free plan can't serve anyway) raise MAX_CHUNKS on Paid. The job walks daily_results in rowid order from its cursor
// (job_cursors): rowid follows started_at, as a row is inserted when its game starts, so a chunk is one rowid range
// of the table itself, never a scan or an extra index. It stops at the first row not yet old enough and resumes there
// next hour. Idempotent: a compacted row isn't written again.
import { DAY_MS } from "@initle/core";

/** Rows per statement: about a ms of D1 time, so other queries never wait behind it. */
export const CHUNK = 100;
/** Statements per run (1 subrequest each, + 1 to read the cursor): ≤ 500 rows an hour, ≤ 24k D1 writes a day. */
export const MAX_CHUNKS = 5;
const CURSOR = "compact_daily_results";
/** Only today's game (a day either side of UTC's) is replayed from its guesses: never compact younger than this. */
const MIN_DAYS = 2;
/** When COMPACT_AFTER_DAYS is unset or not a positive number. */
const DEFAULT_DAYS = 30;
/** SQLite's largest rowid: "no row is too young". */
const MAX_ROWID = "9223372036854775807";

export function compactAfterDays(env: { COMPACT_AFTER_DAYS?: string }): number {
  const n = Number(env.COMPACT_AFTER_DAYS);
  return Number.isFinite(n) && n > 0 ? Math.max(MIN_DAYS, n) : DEFAULT_DAYS;
}

/** Not yet compacted: the first attempt is still an object (compacted ones are numbers; '[]' has none). */
export const UNCOMPACTED = `json_type(attempts, '$[0]') = 'object'`;

/** The guesses dropped, the words each found kept, in order. */
export const COMPACTED = `(SELECT json_group_array(COALESCE(json_extract(a.value, '$.newlyLocked'), 0) ORDER BY a.key) FROM json_each(daily_results.attempts) a)`;

/**
 * The end of the next chunk: ?1 the cursor (last rowid done), ?2 the cutoff (started_at before it is old enough),
 * ?3 the chunk size. The last of the next ?3 rows before the first one too young; the cursor itself if that's the first.
 */
const window = (a: string) => `(SELECT rowid AS id, started_at FROM daily_results WHERE rowid > ?1 ORDER BY rowid LIMIT ?3) ${a}`;
export const CHUNK_END = `(SELECT COALESCE(MAX(w.id), ?1) FROM ${window("w")}
  WHERE w.id < (SELECT COALESCE(MIN(y.id), ${MAX_ROWID}) FROM ${window("y")} WHERE y.started_at >= ?2))`;

export const COMPACT_CHUNK = `UPDATE daily_results SET attempts = ${COMPACTED}
  WHERE rowid > ?1 AND rowid <= ${CHUNK_END} AND ${UNCOMPACTED}`;

export const ADVANCE = `UPDATE job_cursors SET value = ${CHUNK_END} WHERE name = '${CURSOR}' RETURNING value`;

/**
 * The cursor, no higher than the table's last rowid: after a copy or restore renumbers the rows, a cursor past the
 * end would wait for new rows to pass it. Reset it to 0 after a copy/restore (README) to also redo the rows before it.
 */
export const READ_CURSOR = `SELECT MIN(value, COALESCE((SELECT MAX(rowid) FROM daily_results), 0)) AS value FROM job_cursors WHERE name = '${CURSOR}'`;

/** Compact what's older than the cutoff, up to MAX_CHUNKS chunks. Returns the rows compacted. */
export async function compactDailyResults(db: D1Database, now: number, days: number, { chunks = MAX_CHUNKS, chunk = CHUNK } = {}): Promise<number> {
  const cutoff = now - days * DAY_MS;
  const start = await db.prepare(READ_CURSOR).first<{ value: number }>();
  if (!start) return 0;
  let cursor: number = start.value;
  let compacted = 0;
  for (let i = 0; i < chunks; i++) {
    const [rows, advanced] = await db.batch<{ value: number }>([db.prepare(COMPACT_CHUNK).bind(cursor, cutoff, chunk), db.prepare(ADVANCE).bind(cursor, cutoff, chunk)]);
    compacted += rows!.meta.changes ?? 0;
    const next: number = advanced!.results?.[0]?.value ?? cursor;
    // Caught up: the next row isn't old enough yet (or there is none). The first chunk stores a clamped cursor.
    if (next === cursor) break;
    cursor = next;
  }
  return compacted;
}
