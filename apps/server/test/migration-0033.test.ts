// Migration 0033 gives a review decision its note (#291): a column added, no rebuild, and the one decision production
// held before it (iodine, rejected) given its note.
import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const migrationDb = (env as unknown as { MIGRATION_DB: D1Database }).MIGRATION_DB;
const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS;
const NOTE_MIGRATION = "0033_review_notes.sql";
const IODINE_NOTE = "Chemical element: substances aren't proper names.";

/** Undecided reports beside iodine and iron: a migration that rewrote the table would write a row for each. */
const OTHER_REPORTS = 100;
/** The backfilled report, plus what D1 counts for the column's addition. */
const ROWS_WRITTEN_MAX = 2;

const run = (query: string, ...binds: unknown[]) => migrationDb.prepare(query).bind(...binds).run();
const notes = async () => (await migrationDb.prepare("SELECT entry, decision, decision_note FROM entry_reviews WHERE entry IN ('iodine', 'iron') ORDER BY id").all()).results;

let rowsWritten: number;

beforeAll(async () => {
  await applyD1Migrations(migrationDb, migrations.filter((migration) => migration.name < NOTE_MIGRATION));
  await migrationDb.batch([
    migrationDb.prepare("INSERT INTO entry_reviews (initials, entry, reason, occurrences, decision, reviewed_at) VALUES ('I', 'iodine', 'should_count', 1, 'rejected', 1)"),
    migrationDb.prepare("INSERT INTO entry_reviews (initials, entry, reason, occurrences) VALUES ('I', 'iron', 'should_count', 2)"),
    migrationDb.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${OTHER_REPORTS}) INSERT INTO entry_reviews (initials, entry, reason, occurrences) SELECT 'X', 'x' || i, 'should_count', 1 FROM n`,
    ),
  ]);
  const [migration] = migrations.filter((m) => m.name === NOTE_MIGRATION);
  const results = await migrationDb.batch(migration!.queries.map((query) => migrationDb.prepare(query)));
  rowsWritten = results.reduce((sum, result) => sum + result.meta.rows_written, 0);
});

describe("migration 0033", () => {
  it("notes why iodine was rejected, and leaves every other report without a note", async () => {
    expect(await notes()).toEqual([
      { entry: "iodine", decision: "rejected", decision_note: IODINE_NOTE },
      { entry: "iron", decision: null, decision_note: null },
    ]);
  });

  it("writes only the backfilled report: the column is added without a rebuild", () => {
    expect(rowsWritten).toBeLessThanOrEqual(ROWS_WRITTEN_MAX);
  });

  it("refuses a note on an undecided report, an empty one or one over 500 characters", async () => {
    await expect(run("UPDATE entry_reviews SET decision_note = 'why' WHERE entry = 'iron'")).rejects.toThrow(/CHECK/);
    await expect(run("UPDATE entry_reviews SET decision_note = '' WHERE entry = 'iodine'")).rejects.toThrow(/CHECK/);
    await expect(run("UPDATE entry_reviews SET decision_note = ? WHERE entry = 'iodine'", "x".repeat(501))).rejects.toThrow(/CHECK/);
    await run("UPDATE entry_reviews SET decision_note = ? WHERE entry = 'iodine'", "x".repeat(500));
  });
});
