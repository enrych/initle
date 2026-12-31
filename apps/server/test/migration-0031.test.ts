// Migration 0031 makes initials again without daily_date (#272), on a database holding the names data as production
// does: every initials id and its references stay, and a date some initials had becomes that date's row of dailies.
import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const migrationDb = (env as unknown as { MIGRATION_DB: D1Database }).MIGRATION_DB;
const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const GAME_MIGRATION = "0031_game.sql";

const all = async <T>(query: string, ...binds: unknown[]) => (await migrationDb.prepare(query).bind(...binds).all<T>()).results;
const run = (query: string, ...binds: unknown[]) => migrationDb.prepare(query).bind(...binds).run();

/** Initials as production holds them before 0031, with ids that aren't 1, 2, 3: the import numbers them its own way. */
const INITIALS_BEFORE = [
  { id: 7, initials: "DA", daily_date: null },
  { id: 12, initials: "AD", daily_date: "2027-01-01" },
  { id: 40, initials: "D", daily_date: null },
];

beforeAll(async () => {
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name < GAME_MIGRATION));
  await migrationDb.batch([
    migrationDb.prepare("INSERT INTO entity_classes (id, name) VALUES (1, 'person')"),
    migrationDb.prepare("INSERT INTO entities (id, source, wikidata_id, label, class_id, wikipedia_views) VALUES (42, 'wikidata', 42, 'Douglas Adams', 1, 5)"),
    ...INITIALS_BEFORE.map((row) => migrationDb.prepare("INSERT INTO initials (id, initials, daily_date) VALUES (?, ?, ?)").bind(row.id, row.initials, row.daily_date)),
    migrationDb.prepare("INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) VALUES (1, 42, 'Douglas Adams', 7, 'douglasadams', 'wikidata')"),
    migrationDb.prepare("INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) VALUES (2, 42, 'Adams Douglas', 12, 'adamsdouglas', 'wikidata')"),
    migrationDb.prepare("INSERT INTO entity_aliases (id, entity_id, alias, initials_id, match_key, source) VALUES (3, 42, 'Douglasadams', 40, 'douglasadams', 'wikidata')"),
  ]);
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name === GAME_MIGRATION));
});

describe("migration 0031 on the names data", () => {
  it("keeps every initials id with its initials, and drops daily_date", async () => {
    expect(await all("SELECT id, initials FROM initials ORDER BY id")).toEqual(INITIALS_BEFORE.map(({ id, initials }) => ({ id, initials })));
    expect((await all<{ name: string }>("SELECT name FROM pragma_table_info('initials') ORDER BY cid")).map((column) => column.name)).toEqual(["id", "initials"]);
  });

  it("makes a date initials had that date's Daily", async () => {
    expect(await all("SELECT daily_date, initials_id FROM dailies")).toEqual([{ daily_date: "2027-01-01", initials_id: 12 }]);
  });

  it("leaves every alias under its initials, its foreign key whole, and nothing of the rebuild behind", async () => {
    expect(await all("SELECT a.id, i.initials FROM entity_aliases a JOIN initials i ON i.id = a.initials_id ORDER BY a.id")).toEqual([
      { id: 1, initials: "DA" },
      { id: 2, initials: "AD" },
      { id: 3, initials: "D" },
    ]);
    expect(await all("PRAGMA foreign_key_check")).toEqual([]);
    expect(await all("SELECT name FROM sqlite_master WHERE name IN ('initials_kept', 'entity_aliases_initials_id')")).toEqual([]);
  });

  it("keeps initials and their aliases held together: no alias of missing initials, no initials with aliases deleted", async () => {
    await expect(run("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (42, 'X', 999, 'x', 'manual')")).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("DELETE FROM initials WHERE id = 7")).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("INSERT INTO initials (initials) VALUES ('DA')")).rejects.toThrow(/UNIQUE/);
    await expect(run("INSERT INTO initials (initials) VALUES ('da')")).rejects.toThrow(/CHECK/);
  });
});
