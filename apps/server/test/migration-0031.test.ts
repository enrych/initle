// Migration 0031 adds 2.0's game beside the names data (#272) and touches none of its rows: production holds millions
// of entities and aliases, past what one D1 request may spend rewriting them. initials keeps daily_date, empty, until
// #156 drops it.
import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const migrationDb = (env as unknown as { MIGRATION_DB: D1Database }).MIGRATION_DB;
const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const GAME_MIGRATION = "0031_game.sql";

const all = async <T>(query: string, ...binds: unknown[]) => (await migrationDb.prepare(query).bind(...binds).all<T>()).results;
const run = (query: string, ...binds: unknown[]) => migrationDb.prepare(query).bind(...binds).run();
const namesOf = (rows: { name: string }[]) => rows.map((row) => row.name);

/** Initials as production holds them before 0031, with ids that aren't 1, 2, 3: the import numbers them its own way. D has no alias. */
const INITIALS_BEFORE = [
  { id: 7, initials: "DA" },
  { id: 12, initials: "AD" },
  { id: 40, initials: "D" },
];

beforeAll(async () => {
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name < GAME_MIGRATION));
  await migrationDb.batch([
    migrationDb.prepare("INSERT INTO entity_classes (id, name) VALUES (1, 'person')"),
    migrationDb.prepare("INSERT INTO entities (id, source, wikidata_id, label, class_id, wikipedia_views) VALUES (42, 'wikidata', 42, 'Douglas Adams', 1, 5)"),
    ...INITIALS_BEFORE.map((row) => migrationDb.prepare("INSERT INTO initials (id, initials) VALUES (?, ?)").bind(row.id, row.initials)),
    migrationDb.prepare("INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) VALUES (1, 42, 'Douglas Adams', 7, 'douglasadams', 'wikidata')"),
    migrationDb.prepare("INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) VALUES (2, 42, 'Adams Douglas', 12, 'adamsdouglas', 'wikidata')"),
  ]);
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name === GAME_MIGRATION));
});

describe("migration 0031 on the names data", () => {
  it("leaves initials as they were, daily_date included and empty", async () => {
    expect(await all("SELECT id, initials, daily_date FROM initials ORDER BY id")).toEqual(INITIALS_BEFORE.map((row) => ({ ...row, daily_date: null })));
    expect(namesOf(await all("SELECT name FROM pragma_table_info('initials') ORDER BY cid"))).toEqual(["id", "initials", "daily_date"]);
  });

  it("adds the game's tables and the live views, and no index on the names data", async () => {
    expect(namesOf(await all("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('settings', 'dailies', 'daily_games', 'daily_answers', 'entry_reviews') ORDER BY name"))).toEqual([
      "dailies",
      "daily_answers",
      "daily_games",
      "entry_reviews",
      "settings",
    ]);
    expect(namesOf(await all("SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name"))).toEqual(["live_entities", "live_entity_aliases"]);
    expect(await all("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('entities', 'entity_aliases', 'initials') AND name IN ('entities_wikipedia_views', 'entity_aliases_initials_id')")).toEqual([]);
  });

  it("seeds the owner's settings, typo suggestions off", async () => {
    expect(await all("SELECT name, value FROM settings ORDER BY name")).toEqual([
      { name: "playable_min_well_known", value: "15" },
      { name: "typo_suggestions_enabled", value: "false" },
      { name: "well_known_min_views", value: "100000" },
    ]);
  });

  it("keeps every alias under its initials and counts only live entities' aliases", async () => {
    expect(await all("SELECT id FROM live_entity_aliases ORDER BY id")).toEqual([{ id: 1 }, { id: 2 }]);
    await run("UPDATE entities SET deleted_at = 1 WHERE id = 42");
    expect(await all("SELECT id FROM live_entity_aliases")).toEqual([]);
    await run("UPDATE entities SET deleted_at = NULL WHERE id = 42");
    expect(await all("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("makes a Daily a row of dailies, whose initials can't be deleted from under it", async () => {
    await run("INSERT INTO dailies (daily_date, initials_id) VALUES ('2027-01-01', 40)");
    await expect(run("INSERT INTO dailies (daily_date, initials_id) VALUES ('2027-01-02', 999)")).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("DELETE FROM initials WHERE id = 40")).rejects.toThrow(/FOREIGN KEY/);
  });
});
