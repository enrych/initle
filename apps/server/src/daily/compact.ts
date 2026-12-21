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
import { and, dailyResults, eq, jobCursors, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";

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
const UNCOMPACTED = sql`json_type(${dailyResults.attempts}, '$[0]') = 'object'`;

/** The guesses dropped, the words each found kept, in order. */
const COMPACTED = sql`(SELECT json_group_array(COALESCE(json_extract(a.value, '$.newlyLocked'), 0) ORDER BY a.key) FROM json_each(${dailyResults.attempts}) a)`;

/** Where the job is: the cursor (last rowid done), the cutoff (started_at before it is old enough) and the chunk size. */
type ChunkAt = { cursor: number; cutoff: number; chunk: number };

/** The next `chunk` rows after the cursor, by rowid (SQLite's own row number: not in the schema). */
const nextRows = ({ cursor, chunk }: ChunkAt, name: string) =>
  sql`(SELECT rowid AS id, ${dailyResults.started_at} FROM ${dailyResults} WHERE rowid > ${cursor} ORDER BY rowid LIMIT ${chunk}) ${sql.raw(name)}`;

/** The end of the next chunk: the last of the next rows before the first one too young; the cursor itself if that's the first. */
const chunkEnd = (at: ChunkAt) => sql<number>`(SELECT COALESCE(MAX(w.id), ${at.cursor}) FROM ${nextRows(at, "w")}
  WHERE w.id < (SELECT COALESCE(MIN(y.id), ${sql.raw(MAX_ROWID)}) FROM ${nextRows(at, "y")} WHERE y.started_at >= ${at.cutoff}))`;

export const compactChunk = (orm: Database, at: ChunkAt) =>
  orm
    .update(dailyResults)
    .set({ attempts: COMPACTED })
    .where(and(sql`rowid > ${at.cursor}`, sql`rowid <= ${chunkEnd(at)}`, UNCOMPACTED));

export const advanceCursor = (orm: Database, at: ChunkAt) =>
  orm.update(jobCursors).set({ value: chunkEnd(at) }).where(eq(jobCursors.name, CURSOR)).returning({ value: jobCursors.value });

/**
 * The cursor, no higher than the table's last rowid: after a copy or restore renumbers the rows, a cursor past the
 * end would wait for new rows to pass it. Reset it to 0 after a copy/restore (README) to also redo the rows before it.
 */
const readCursor = (orm: Database) =>
  orm
    .select({ value: sql<number>`MIN(${jobCursors.value}, COALESCE((SELECT MAX(rowid) FROM ${dailyResults}), 0))` })
    .from(jobCursors)
    .where(eq(jobCursors.name, CURSOR))
    .get();

/** Compact what's older than the cutoff, up to MAX_CHUNKS chunks. Returns the rows compacted. */
export async function compactDailyResults(db: D1Database, now: number, days: number, { chunks = MAX_CHUNKS, chunk = CHUNK } = {}): Promise<number> {
  const orm = database(db);
  const cutoff = now - days * DAY_MS;
  const start = await readCursor(orm);
  if (!start) return 0;
  let cursor: number = start.value;
  let compacted = 0;
  for (let i = 0; i < chunks; i++) {
    const at = { cursor, cutoff, chunk };
    const [rows, advanced] = await orm.batch([compactChunk(orm, at), advanceCursor(orm, at)]);
    compacted += rows.meta.changes ?? 0;
    const next: number = advanced[0]?.value ?? cursor;
    // Caught up: the next row isn't old enough yet (or there is none). The first chunk stores a clamped cursor.
    if (next === cursor) break;
    cursor = next;
  }
  return compacted;
}
