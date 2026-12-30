import { dayDate, kindIdOf, type NameKind, spellingsOf } from "@initle/core";
import { SQLiteSyncDialect, type SQL, identities, nameSpellings, names } from "@initle/db";
import { database } from "@initle/db/d1";
import { env } from "cloudflare:workers";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { signInWith } from "../src/auth/sign-in";
import type { Player } from "../src/players/player";
import { signPlayerToken } from "../src/players/player-token";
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

/** Load the dev seed of the names index (seeds/names.sql), as `pnpm dev` and the e2e Workers do. */
export async function loadNamesSeed(): Promise<void> {
  const seed = (env as unknown as { TEST_NAMES_SEED: string }).TEST_NAMES_SEED;
  for (const statement of seed.split("\n").filter((line) => line.trim() && !line.startsWith("--"))) await db.prepare(statement).run();
}

/** What the import may know of a name, for its details. */
type NameAbout = Partial<Pick<typeof names.$inferInsert, "year" | "country" | "description"> & { kind: NameKind }>;

/**
 * Add a name to the index as the import would: its own spellings, then those of its alternate names, each as written
 * and with its fame. Returns its id.
 */
export async function addName(wikidataId: number, name: string, fame: number, alternateNames: readonly string[] = [], about: NameAbout = {}): Promise<number> {
  const { kind, ...details } = about;
  const kindId = kind === undefined ? null : kindIdOf(kind);
  const [row] = await orm.insert(names).values({ wikidata_id: wikidataId, name, fame, kind_id: kindId, ...details }).returning({ id: names.id });
  const spellingRows = (written: string) =>
    spellingsOf(written).map((s) => ({ initials: s.initials, match_key: s.matchKey, sound_key: s.soundKey, name_id: row!.id, fame, spelling: written }));
  const spellings = [name, ...alternateNames].flatMap(spellingRows);
  await orm.insert(nameSpellings).values(spellings).onConflictDoNothing();
  return row!.id;
}

let n = 0;
/** A fresh random token, as a new device makes for itself (32 hex chars). */
export const newToken = () => (++n).toString(16).padStart(8, "0") + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** The secret the test Worker signs players' tokens with (vitest.config.ts). */
export const PLAYER_TOKEN_SECRET = (env as unknown as Env).PLAYER_TOKEN_SECRET!;

/** The token the server signs for this player. */
export const tokenOf = (player: Pick<Player, "account_id">) => signPlayerToken(PLAYER_TOKEN_SECRET, player.account_id);

/** A player and the token its device holds. */
export async function makePlayer(name = "Tester", opts: { hidden?: boolean } = {}): Promise<{ player: Player; token: string }> {
  const player = await saveProfile(db, null, { name, avatar: "fox", hidden: opts.hidden }, async () => true);
  return { player, token: await tokenOf(player) };
}

/** The device of the player with this account id signs in with Google as `subject`, whose profile has this photo (null: none). */
export async function signInWithGoogle(accountId: string, subject: string, pictureUrl: string | null) {
  await signInWith(db, "google", subject, accountId);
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

/**
 * What `real` is asked while a test runs: D1 trips (every statement run on its own, and every batch, is one), the
 * statements in them, and the rows D1 read and wrote for them.
 */
export function countingDb(real: D1Database) {
  const trips = { n: 0, statements: 0, rowsRead: 0, rowsWritten: 0 };
  const count = <R extends { meta: { rows_read: number; rows_written: number } }>(results: R[]): R[] => {
    trips.n++;
    trips.statements += results.length;
    for (const result of results) {
      trips.rowsRead += result.meta.rows_read;
      trips.rowsWritten += result.meta.rows_written;
    }
    return results;
  };
  const realOf = new WeakMap<object, D1PreparedStatement>();
  const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
    const w = {
      bind: (...a: unknown[]) => wrap(s.bind(...a)),
      first: (...a: [string?]) => (trips.n++, trips.statements++, s.first(...(a as []))),
      all: async () => count([await s.all()])[0],
      run: async () => count([await s.run()])[0],
      // raw() reports no rows read, so the statement runs as a batch of one, whose rows come in column order too.
      raw: async () => count(await real.batch<Record<string, unknown>>([s]))[0]!.results.map((row) => Object.values(row)),
    } as unknown as D1PreparedStatement;
    realOf.set(w, s);
    return w;
  };
  const db = {
    prepare: (q: string) => wrap(real.prepare(q)),
    batch: async (stmts: D1PreparedStatement[]) => count(await real.batch(stmts.map((s) => realOf.get(s) ?? s))),
    withSession: () => db,
    getBookmark: () => null,
  } as unknown as D1Database;
  return { db, trips };
}

const FAILED_QUERY_PROFILE = { email: "ada@example.com", name: "Ada Lovelace", picture_url: "https://lh3.googleusercontent.com/a/ada" };
const FAILED_QUERY_SUBJECT = "sub-failed-query";
/** What `failQuery`'s statement was given: a log of its failure must carry none of it. */
export const FAILED_QUERY_PARAMETERS = [FAILED_QUERY_SUBJECT, ...Object.values(FAILED_QUERY_PROFILE)];

/** The error of a real statement D1 refuses: a sign-in for a player that doesn't exist. */
export async function failQuery(): Promise<unknown> {
  try {
    await orm.insert(identities).values({ provider: "google", subject: FAILED_QUERY_SUBJECT, player_id: -1, created_at: 0, ...FAILED_QUERY_PROFILE });
  } catch (e) {
    return e;
  }
  throw new Error("The statement was expected to fail");
}
