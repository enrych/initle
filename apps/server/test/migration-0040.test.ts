// Migration 0040 counts how often players found an entity by each alias (#343): the column added without a rebuild,
// live_entity_aliases showing it, and the backfill writing only the aliases found in a Daily. The rows written and the
// time are printed for the PR.
import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const migrationDb = (env as unknown as { MIGRATION_DB: D1Database }).MIGRATION_DB;
const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const FINDS_MIGRATION = "0040_alias_play_count.sql";

/** Aliases beside the found ones: a migration that rewrote the table would write a row for each. */
const OTHER_ALIASES = 200_000;
const PLAYERS = 3;
const DATES = ["2026-12-30", "2026-12-31"];
/** Each found alias's row, D1 counting up to two writes a row. */
const ROWS_WRITTEN_MAX = 3 * 2;

const all = async <T>(query: string) => (await migrationDb.prepare(query).all<T>()).results;
const seq = (n: number) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${n})`;

/** The aliases found, each its own entity's: by all 3 players on both dates, by 2 players on one date, and by 1 player once. */
const FOUND = { everyGame: 1, twoGames: 2, oneGame: 3 };
const GAMES_FOUND_IN: Record<number, [player: number, date: string][]> = {
  [FOUND.everyGame]: DATES.flatMap((date) => [1, 2, 3].map((player): [number, string] => [player, date])),
  [FOUND.twoGames]: [
    [1, DATES[0]!],
    [2, DATES[0]!],
  ],
  [FOUND.oneGame]: [[3, DATES[1]!]],
};

const LABEL = "Quill Xant";

let cost: { rowsWritten: number; rowsRead: number; ms: number };

beforeAll(async () => {
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name < FINDS_MIGRATION));
  const answers = Object.entries(GAMES_FOUND_IN).flatMap(([entity, games]) => games.map(([player, date]) => `(${player}, '${date}', ${entity}, ${entity}, 'x', 1)`));
  await migrationDb.batch(
    [
      "INSERT INTO entity_classes (id, name) VALUES (1, 'person')",
      "INSERT INTO initials (id, initials) VALUES (1, 'QX')",
      `${seq(3 + OTHER_ALIASES)} INSERT INTO entities (id, source, wikidata_id, label, class_id, wikipedia_views) SELECT i, 'wikidata', i, 'Entity ' || i, 1, i FROM n`,
      `${seq(3 + OTHER_ALIASES)} INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) SELECT i, i, 'Entity ' || i, 1, 'entity', 'wikidata' FROM n`,
      `${seq(PLAYERS)} INSERT INTO players (id, account_id, friend_code, name, created_at, last_seen_at) SELECT i, printf('01890000-0000-7000-8000-%012d', i), 'QBCDE' || char(64 + i), 'Player ' || i, 1, 1 FROM n`,
      `INSERT INTO dailies (daily_date, initials_id) VALUES ${DATES.map((date) => `('${date}', 1)`).join(", ")}`,
      `INSERT INTO daily_games (player_id, daily_date, started_at) SELECT p.id, d.daily_date, 1 FROM players p CROSS JOIN dailies d`,
      `INSERT INTO daily_answers (player_id, daily_date, entity_id, alias_id, entry, created_at) VALUES ${answers.join(", ")}`,
    ].map((query) => migrationDb.prepare(query)),
  );

  const [finds] = migrations.filter((migration) => migration.name === FINDS_MIGRATION);
  const start = performance.now();
  const results = await migrationDb.batch(finds!.queries.map((query) => migrationDb.prepare(query)));
  cost = { rowsWritten: results.reduce((sum, result) => sum + result.meta.rows_written, 0), rowsRead: results.reduce((sum, result) => sum + result.meta.rows_read, 0), ms: performance.now() - start };
  console.log(`0040 on ${3 + OTHER_ALIASES} aliases: ${results.length} statements, ${cost.rowsWritten} rows written, ${cost.rowsRead} rows read, ${cost.ms.toFixed(0)} ms`);
}, 120_000);

describe("migration 0040", () => {
  it("counts each alias once per Daily game that found its entity by it, and every other alias 0", async () => {
    expect(await all("SELECT id, play_count FROM entity_aliases WHERE play_count > 0 ORDER BY id")).toEqual([
      { id: FOUND.everyGame, play_count: 6 },
      { id: FOUND.twoGames, play_count: 2 },
      { id: FOUND.oneGame, play_count: 1 },
    ]);
    expect(await all("SELECT COUNT(*) AS n FROM entity_aliases WHERE play_count = 0")).toEqual([{ n: OTHER_ALIASES }]);
  });

  it("shows the count through live_entity_aliases", async () => {
    expect(await all(`SELECT play_count FROM live_entity_aliases WHERE id = ${FOUND.everyGame}`)).toEqual([{ play_count: 6 }]);
  });

  it("writes only the aliases found: the column is added without a rebuild", () => {
    expect(cost.rowsWritten).toBeLessThanOrEqual(ROWS_WRITTEN_MAX);
  });

  it("gives an alias added after it no finds", async () => {
    await migrationDb.prepare(`INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (${FOUND.oneGame}, '${LABEL}', 1, 'quillxant', 'manual')`).run();
    expect(await all(`SELECT play_count FROM entity_aliases WHERE alias = '${LABEL}'`)).toEqual([{ play_count: 0 }]);
  });
});
