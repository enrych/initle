import { type Puzzle, dayDate, sha256Hex } from "@initle/core";
import { env } from "cloudflare:workers";
import { forgetCatalogue, getPuzzle } from "../src/catalogue/puzzles";
import { forgetDailies } from "../src/daily/schedule";
import type { Player } from "../src/players/player";
import { saveProfile } from "../src/players/players";

export const db = env.DB;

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

/** A finished (or in-progress) Daily row of `guesses` blank attempts, with a time taken of `ms`. */
export async function putResult(playerId: number, day: number, r: { guesses: number; solved: boolean; done?: boolean; ms?: number }) {
  const attempts = JSON.stringify(Array.from({ length: r.guesses }, () => ({ guess: "", newlyLocked: 0 })));
  const at = (r.done ?? true) ? 1000 + (r.ms ?? 5000) : null;
  await db
    .prepare("INSERT INTO daily_results (player_id, puzzle_id, attempts, started_at, solved_at, failed_at) VALUES (?, ?, ?, 1000, ?, ?)")
    .bind(playerId, (await dailyItem(day)).id, attempts, r.solved ? at : null, r.solved ? null : at)
    .run();
}

export async function setStreak(playerId: number, cur: number, best: number, lastDay: number) {
  await db.prepare("UPDATE players SET cur_streak = ?, best_streak = ?, last_solved_puzzle_id = ? WHERE id = ?").bind(cur, best, (await dailyItem(lastDay)).id, playerId).run();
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

/** D1 trips: every statement run on its own, and every batch, counts one. */
export function countingDb(real: D1Database) {
  const trips = { n: 0 };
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
    prepare: (q: string) => wrap(real.prepare(q)),
    batch: (stmts: D1PreparedStatement[]) => (trips.n++, real.batch(stmts.map((s) => realOf.get(s) ?? s))),
    withSession: () => db,
    getBookmark: () => null,
  } as unknown as D1Database;
  return { db, trips };
}
