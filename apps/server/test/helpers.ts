import { dayDate, sha256Hex } from "@initle/core";
import { SQLiteSyncDialect, type SQL } from "@initle/db";
import { database } from "@initle/db/d1";
import { env } from "cloudflare:workers";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { signInWith } from "../src/auth/sign-in";
import type { Player } from "../src/players/player";
import { saveProfile } from "../src/players/players";

export const db = env.DB;
/** The test database through Drizzle, as the Worker's queries are built on it. */
export const orm = database(db);

const dialect = new SQLiteSyncDialect();
/** A Drizzle query's SQL text, as D1 is sent it. */
export const sqlOf = (query: { getSQL(): SQL }) => dialect.sqlToQuery(query.getSQL()).sql;

let n = 0;
/** A fresh random device token (32 hex chars). */
export const newToken = () => (++n).toString(16).padStart(8, "0") + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** A player with its own device token. Returns the token too (to sign in or link it). */
export async function makePlayer(name = "Tester", opts: { hidden?: boolean } = {}): Promise<{ player: Player; token: string; hash: string }> {
  const token = newToken();
  const player = await saveProfile(db, token, { name, avatar: "fox", hidden: opts.hidden }, async () => true);
  return { player, token, hash: await sha256Hex(token) };
}

/** The device with this token hash signs in with Google as `subject`, whose profile has this photo (null: none). */
export async function signInWithGoogle(hash: string, subject: string, pictureUrl: string | null) {
  await signInWith(db, "google", subject, hash);
  await saveIdentityProfile(db, "google", subject, { email: `${subject}@example.com`, name: `Google Name ${subject}`, pictureUrl });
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
