import { type Puzzle, dayDate, sha256Hex } from "@initle/core";
import { SQLiteSyncDialect, type SQL } from "@initle/db";
import { database } from "@initle/db/d1";
import { env } from "cloudflare:workers";
import { forgetCatalogue, getPuzzle } from "../src/catalogue/puzzles";
import { CATALOGUE } from "../src/catalogue/queries";
import { SOLO_QUERIES } from "../src/solo/progress";
import { forgetDailies } from "../src/daily/schedule";
import type { Player } from "../src/players/player";
import { saveProfile } from "../src/players/players";

export const db = env.DB;
/** The test database through Drizzle, as the Worker's queries are built on it. */
export const orm = database(db);

const dialect = new SQLiteSyncDialect();
/** A Drizzle query's SQL text, as D1 is sent it. */
export const sqlOf = (query: { getSQL(): SQL }) => dialect.sqlToQuery(query.getSQL()).sql;

/** The rows D1 reads to run a Drizzle read query: its cost, the same on any machine (wall-clock time is not). */
export async function rowsRead(query: { getSQL(): SQL }): Promise<number> {
  const { sql, params } = dialect.sqlToQuery(query.getSQL());
  return (await db.prepare(sql).bind(...params).all()).meta.rows_read;
}

/**
 * Every catalogue and Solo query (catalogue/queries.ts CATALOGUE, solo/progress.ts SOLO_QUERIES), built with sample
 * arguments, `n` values to each list: name and SQL text. Typed on both, so a new query needs its sample here.
 */
export function catalogueQueries(n: number): [string, string][] {
  const list = <T>(make: (k: number) => T) => Array.from({ length: n }, (_, k) => make(k + 1));
  const ids = list((k) => `movies-${k}`);
  const seqs = list((k) => k);
  const queries: Record<keyof typeof CATALOGUE | keyof typeof SOLO_QUERIES, { getSQL(): SQL }> = {
    packs: CATALOGUE.packs(orm),
    byId: CATALOGUE.byId(orm, ids[0]!),
    byIds: CATALOGUE.byIds(orm, ids),
    bySeqs: CATALOGUE.bySeqs(orm, "movies", seqs),
    byDate: CATALOGUE.byDate(orm, "2030-01-01"),
    byDates: CATALOGUE.byDates(orm, list((k) => `2030-01-${String(k).padStart(2, "0")}`)),
    idByDate: CATALOGUE.idByDate(orm, "2030-01-01"),
    unusedBySeqs: CATALOGUE.unusedBySeqs(orm, "movies", seqs),
    unusedFrom: CATALOGUE.unusedFrom(orm, "movies", 1),
    unusedBefore: CATALOGUE.unusedBefore(orm, "movies", 1),
    setDaily: CATALOGUE.setDaily(orm, "2030-01-01", ids[0]!),
    unusedLeft: CATALOGUE.unusedLeft(orm),
    initialsMissing: CATALOGUE.initialsMissing(orm, 500, []),
    setInitials: CATALOGUE.setInitials(orm, [{ id: ids[0]!, answer: "An Answer", initials: "AA" }]),
    unnumbered: CATALOGUE.unnumbered(orm, 1000),
    numberIds: CATALOGUE.numberIds(orm, "movies", ids),
    numberedCount: CATALOGUE.numberedCount(orm, "movies", ids),
    placesByPlayer: SOLO_QUERIES.placesByPlayer(orm, 1, ["movies"]),
    placesByToken: SOLO_QUERIES.placesByToken(orm, "hash", ["movies"]),
    savePlace: SOLO_QUERIES.savePlace(orm, 1, "movies", { cycle: 0, size: 1, position: 0, played: 0 }, 1),
  };
  return Object.entries(queries).map(([name, query]) => [name, sqlOf(query)]);
}

/** Forget what this isolate cached of the catalogue and the Dailies, so each test reads what it set up. */
export function forgetCaches(): void {
  forgetCatalogue();
  forgetDailies();
}

let n = 0;
/** A fresh random device token (32 hex chars). */
export const newToken = () => (++n).toString(16).padStart(8, "0") + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** A player with its own device token. Returns the token too (to sign in or link it). */
export async function makePlayer(name = "Tester", opts: { hidden?: boolean } = {}): Promise<{ player: Player; token: string; hash: string }> {
  const token = newToken();
  const player = await saveProfile(db, token, { name, avatar: "fox", hidden: opts.hidden }, async () => true);
  return { player, token, hash: await sha256Hex(token) };
}

/**
 * The puzzle that is the Daily of `day`. Past days and tomorrow have theirs from the seed; a later day is given an
 * unused puzzle here (results are keyed by puzzle, #94).
 */
export async function dailyItem(day: number): Promise<Puzzle> {
  const date = dayDate(day);
  let row = await db.prepare("SELECT id FROM puzzles WHERE daily_date = ?").bind(date).first<{ id: string }>();
  if (!row) {
    row = await db.prepare("SELECT id FROM puzzles WHERE daily_date IS NULL ORDER BY id LIMIT 1").first<{ id: string }>();
    await db.prepare("UPDATE puzzles SET daily_date = ? WHERE id = ?").bind(date, row!.id).run();
    forgetCaches();
  }
  return (await getPuzzle(db, row!.id))!;
}

/** A finished (or in-progress) Daily game of `guesses` guesses whose text wasn't kept, with a time taken of `ms`. */
export async function putResult(playerId: number, day: number, r: { guesses: number; solved: boolean; done?: boolean; ms?: number }) {
  const at = (r.done ?? true) ? 1000 + (r.ms ?? 5000) : null;
  const date = dayDate(day);
  await db.batch([
    db
      .prepare("INSERT INTO daily_results (player_id, puzzle_id, daily_date, guesses, started_at, solved_at, failed_at) VALUES (?, ?, ?, ?, 1000, ?, ?)")
      .bind(playerId, (await dailyItem(day)).id, date, r.guesses, r.solved ? at : null, r.solved ? null : at),
    db
      .prepare(
        `WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k + 1 FROM n WHERE k < ?3)
         INSERT INTO daily_guesses (player_id, daily_date, guess_number, guess, words_found) SELECT ?1, ?2, k, NULL, 0 FROM n WHERE ?3 > 0`,
      )
      .bind(playerId, date, r.guesses),
  ]);
}

export async function setStreak(playerId: number, cur: number, best: number, lastDay: number) {
  await db.prepare("UPDATE players SET cur_streak = ?, best_streak = ?, last_played_date = ? WHERE id = ?").bind(cur, best, dayDate(lastDay), playerId).run();
}

/** The query plan of `sql` (one line per step), its parameters bound to nulls. */
export async function explain(sql: string, on: D1Database = db): Promise<string[]> {
  const numbered = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
  const params = numbered.length ? Math.max(...numbered) : (sql.match(/\?/g) ?? []).length;
  const plan = await on.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...Array.from({ length: params }, () => null)).all<{ detail: string }>();
  return plan.results.map((r) => r.detail);
}

export const count = async (table: string, where = "1=1", ...binds: unknown[]) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).bind(...binds).first<{ n: number }>())!.n;

/** D1 trips: every statement run on its own, and every batch, counts one. `statements`: the SQL of each, in order. */
export function countingDb(real: D1Database) {
  const trips = { n: 0 };
  const statements: string[] = [];
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = {
      bind: (...a: unknown[]) => wrap(s.bind(...a)),
      first: (...a: [string?]) => (trips.n++, s.first(...(a as []))),
      all: () => (trips.n++, s.all()),
      run: () => (trips.n++, s.run()),
      raw: (...a: unknown[]) => (trips.n++, (s.raw as (...x: unknown[]) => unknown)(...a)),
    } as unknown as D1PreparedStatement;
    realOf.set(w, s);
    return w;
  };
  const db = {
    prepare: (q: string) => (statements.push(q), wrap(real.prepare(q))),
    batch: (stmts: D1PreparedStatement[]) => (trips.n++, real.batch(stmts.map((s) => realOf.get(s) ?? s))),
    withSession: () => db,
    getBookmark: () => null,
  } as unknown as D1Database;
  return { db, trips, statements };
}
