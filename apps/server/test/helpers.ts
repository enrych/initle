import { dayDate, matchKey, spellingsOf } from "@initle/core";
import { SQLiteSyncDialect, type SQL, WELL_KNOWN_MIN_VIEWS_SETTING, entities, entityAliases, entityClasses, eq, identities, initials, recountWellKnownSql, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { env } from "cloudflare:workers";
import { saveIdentityProfile } from "../src/auth/identity-profile";
import { signInWith } from "../src/auth/sign-in";
import { forgetGameSettings } from "../src/names/game-settings";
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

/** Load the dev seed of the names data (seeds/names.sql), as `pnpm dev` and the e2e Workers do. */
export async function loadNamesSeed(): Promise<void> {
  const seed = (env as unknown as { TEST_NAMES_SEED: string }).TEST_NAMES_SEED;
  for (const statement of seed.split("\n").filter((line) => line.trim() && !line.startsWith("--"))) await db.prepare(statement).run();
}

/** What the import may know of an entity, for its details. */
type EntityAbout = { className?: string; description?: string };

/** Above the dev seed's real Wikidata items and the scale test's made-up ones, so a test may load either beside its own. */
let wikidataIds = 3_000_000_000;

/**
 * Add an entity as the import would: its label and each alternate name as an alias under each of its initials
 * readings. `wikipediaViews` null: one the owner added by hand (source manual). Returns its id.
 */
export async function addEntity(label: string, wikipediaViews: number | null, alternateNames: readonly string[] = [], about: EntityAbout = {}): Promise<number> {
  const classId = await entityClassId(about.className ?? "person");
  const isManual = wikipediaViews === null;
  const [row] = await orm
    .insert(entities)
    .values({ source: isManual ? "manual" : "wikidata", wikidata_id: isManual ? null : ++wikidataIds, label, class_id: classId, wikipedia_views: wikipediaViews, description: about.description ?? null })
    .returning({ id: entities.id });
  for (const written of [label, ...alternateNames]) for (const spelling of spellingsOf(written)) await addAlias(row!.id, written, spelling.initials);
  return row!.id;
}

/** Add `alias` of the entity under `initialsText`, as written, and recount the initials as the import does. Returns its id. */
export async function addAlias(entityId: number, alias: string, initialsText: string, source: "wikidata" | "manual" = "wikidata"): Promise<number> {
  const values = { entity_id: entityId, alias, initials_id: await initialsIdOf(initialsText), match_key: matchKey(alias), source };
  const [row] = await orm.insert(entityAliases).values(values).onConflictDoNothing().returning({ id: entityAliases.id });
  await orm.run(recountWellKnownSql(eq(initials.initials, initialsText)));
  return row?.id ?? (await aliasIdOf(entityId, alias, initialsText));
}

/** Recount every initials' well-known entities, as the import does after a change it made other than by addAlias. */
export const recountAllInitials = () => orm.run(recountWellKnownSql(sql`true`));

/** The id of the entity's alias spelt `alias` under `initialsText`. */
export async function aliasIdOf(entityId: number, alias: string, initialsText: string): Promise<number> {
  const query = "SELECT a.id FROM entity_aliases a JOIN initials i ON i.id = a.initials_id WHERE a.entity_id = ? AND i.initials = ? AND a.match_key = ?";
  return (await db.prepare(query).bind(entityId, initialsText, matchKey(alias)).first<{ id: number }>())!.id;
}

/** How many games found the entity by its alias spelt `alias` under `initialsText`. */
export async function playCountOf(entityId: number, alias: string, initialsText: string): Promise<number> {
  const query = "SELECT a.play_count FROM entity_aliases a JOIN initials i ON i.id = a.initials_id WHERE a.entity_id = ? AND i.initials = ? AND a.match_key = ?";
  return (await db.prepare(query).bind(entityId, initialsText, matchKey(alias)).first<{ play_count: number }>())!.play_count;
}

/** The id of the initials `text`, added if new. */
export async function initialsIdOf(text: string): Promise<number> {
  await orm.insert(initials).values({ initials: text }).onConflictDoNothing();
  return (await orm.select({ id: initials.id }).from(initials).where(eq(initials.initials, text)))[0]!.id;
}

async function entityClassId(name: string): Promise<number> {
  await orm.insert(entityClasses).values({ name }).onConflictDoNothing();
  return (await orm.select({ id: entityClasses.id }).from(entityClasses).where(eq(entityClasses.name, name)))[0]!.id;
}

/**
 * Set the owner's setting `name` (the settings table) to `value`, and drop this isolate's cached settings so it applies
 * now. well_known_min_views recounts every initials, as the import's settings command does.
 */
export async function setSetting(name: string, value: unknown): Promise<void> {
  await db.prepare("INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").bind(name, JSON.stringify(value)).run();
  if (name === WELL_KNOWN_MIN_VIEWS_SETTING) await recountAllInitials();
  forgetGameSettings();
}

/** Make `initialsText` the Daily of `date` (the initials made if new), as a draw or the owner would. */
export async function setDaily(date: string, initialsText: string): Promise<void> {
  const initialsId = await initialsIdOf(initialsText);
  await db.prepare("INSERT INTO dailies (daily_date, initials_id) VALUES (?, ?) ON CONFLICT (daily_date) DO UPDATE SET initials_id = excluded.initials_id").bind(date, initialsId).run();
}

/** Record a game of the Daily of `day` by the player, started at `startedAt` (the initials of that date made if none). */
export async function addDailyGame(playerId: number, day: number, startedAt = Date.now()): Promise<void> {
  const date = dayDate(day);
  const initialsId = await initialsIdOf(`ZZ${dailyInitialsSuffix(day)}`);
  await db.prepare("INSERT INTO dailies (daily_date, initials_id) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(date, initialsId).run();
  await db.prepare("INSERT INTO daily_games (player_id, daily_date, started_at) VALUES (?, ?, ?)").bind(playerId, date, startedAt).run();
}

/**
 * Record games of the Daily on the `length` dates up to `lastDay`: a streak of that length as of then. A `best` longer
 * than it is a run of that length ending two days before this one starts.
 */
export async function addStreak(playerId: number, lastDay: number, length: number, best = length): Promise<void> {
  const firstDay = lastDay - length + 1;
  const runs = best > length ? [{ from: firstDay - 1 - best, to: firstDay - 2 }] : [];
  for (const run of [...runs, { from: firstDay, to: lastDay }]) for (let day = run.from; day <= run.to; day++) await addDailyGame(playerId, day);
}

/** Initials no real game draws (A–Z letters from the day number), each date its own. */
function dailyInitialsSuffix(day: number): string {
  let letters = "";
  for (let rest = day; rest > 0; rest = Math.floor(rest / 26)) letters += String.fromCharCode(65 + (rest % 26));
  return letters;
}

let n = 0;
/** A fresh random token, as a new device makes for itself (32 hex chars). */
export const newToken = () => (++n).toString(16).padStart(8, "0") + crypto.randomUUID().replace(/-/g, "").slice(0, 24);

/** The secret the test Worker signs players' tokens with (vitest.config.ts). */
export const PLAYER_TOKEN_SECRET = (env as unknown as Env).PLAYER_TOKEN_SECRET!;

/** The token the server signs for this player. */
export const tokenOf = (player: Pick<Player, "account_id">) => signPlayerToken(PLAYER_TOKEN_SECRET, player.account_id);

/** A player and the token its device holds. */
export async function makePlayer(name = "Tester"): Promise<{ player: Player; token: string }> {
  const player = await saveProfile(db, null, { name }, async () => true);
  return { player, token: await tokenOf(player) };
}

/** The device of the player with this account id signs in with Google as `subject`, whose profile has this photo (null: none). */
export async function signInWithGoogle(accountId: string, subject: string, pictureUrl: string | null) {
  await signInWith(db, "google", subject, accountId);
  await saveIdentityProfile(db, "google", subject, { email: `${subject}@example.com`, name: `Google Name ${subject}`, pictureUrl });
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

/**
 * `real`, but every statement whose SQL matches `failing` fails as an overloaded D1 does: for work a request must
 * survive without. `attempts`: how many such statements were run.
 */
export function failingDb(real: D1Database, failing: RegExp) {
  const attempts = { n: 0 };
  const overloaded = async (): Promise<never> => {
    attempts.n++;
    throw new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long.");
  };
  const failingStatement = (): D1PreparedStatement => ({ bind: failingStatement, first: overloaded, all: overloaded, run: overloaded, raw: overloaded }) as unknown as D1PreparedStatement;
  const db = {
    prepare: (q: string) => (failing.test(q) ? failingStatement() : real.prepare(q)),
    batch: (stmts: D1PreparedStatement[]) => real.batch(stmts),
    withSession: () => db,
    getBookmark: () => null,
  } as unknown as D1Database;
  return { db, attempts };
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
