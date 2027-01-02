// recountAllInitials against a migrated database at a size that needs slices: D1's reads and writes run on it.
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { literalSql } from "../src/sql-literals";
import { applyAsOne, setWellKnownMinViews } from "./entity-rows";
import { migrated } from "./migrated-db";

const d1 = vi.hoisted(() => ({ db: null as DatabaseSync | null, statements: [] as string[][] }));
vi.mock("../src/d1", async (original) => ({
  ...(await original<typeof import("../src/d1")>()),
  readRows: async (query: { getSQL(): import("@initle/db").SQL }) => d1.db!.prepare(literalSql(query.getSQL())).all(),
  applyStatements: async (statements: string[]) => {
    d1.statements.push(statements);
    applyAsOne(d1.db!, statements);
  },
}));

const { ALIASES_PER_SLICE, recountAllInitials } = await import("../src/initials/recount");
const { DEV_DATABASE } = await import("../src/d1");

const MIN_VIEWS = 100_000;
/** Initials by id and how many aliases of distinct well-known entities each has: slices must cut between them. */
const ALIASES_BY_INITIALS = [
  { initials: "A", aliases: ALIASES_PER_SLICE + 5 },
  { initials: "B", aliases: ALIASES_PER_SLICE / 2 },
  { initials: "C", aliases: ALIASES_PER_SLICE / 2 + 10 },
  { initials: "D", aliases: 3 },
  { initials: "E", aliases: 0 },
];
/** Distinct match keys, written in letters only (the match_key check). */
const LETTERS = (n: string) => `char(97 + ${n} % 26) || char(97 + (${n} / 26) % 26) || char(97 + (${n} / 676) % 26) || char(97 + (${n} / 17576) % 26)`;

/** One entity of MIN_VIEWS views per alias, each alias its entity's only one. */
function seed(db: DatabaseSync): void {
  setWellKnownMinViews(db, MIN_VIEWS);
  // The trigram index isn't what is tested, and would take most of the time.
  db.exec("DROP TRIGGER entity_aliases_trigram_insert");
  let entityId = 0;
  for (const { initials, aliases } of ALIASES_BY_INITIALS) {
    db.prepare("INSERT INTO initials (initials) VALUES (?)").run(initials);
    if (aliases === 0) continue;
    const first = entityId + 1;
    entityId += aliases;
    const range = `WITH RECURSIVE n(i) AS (SELECT ${first} UNION ALL SELECT i + 1 FROM n WHERE i < ${entityId})`;
    db.exec(`${range} INSERT INTO entities (id, source, wikidata_id, label, class_id, wikipedia_views) SELECT i, 'wikidata', i, 'Entity', 1, ${MIN_VIEWS} FROM n`);
    db.exec(`${range} INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) SELECT i, 'Entity', (SELECT id FROM initials WHERE initials = '${initials}'), ${LETTERS("i")}, 'wikidata' FROM n`);
  }
}

const counts = (db: DatabaseSync) => db.prepare("SELECT initials, well_known_count AS count FROM initials ORDER BY id").all().map((row) => ({ ...row }));

describe("recounting every initials", () => {
  beforeAll(() => {
    d1.db = migrated();
    seed(d1.db);
  });

  afterEach(() => {
    d1.statements = [];
    vi.restoreAllMocks();
  });

  it("writes every count, one statement a batch, none over a slice's aliases unless one initials alone has more", { timeout: 60_000 }, async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await recountAllInitials(DEV_DATABASE);
    expect(counts(d1.db!)).toEqual(ALIASES_BY_INITIALS.map(({ initials, aliases }) => ({ initials, count: aliases })));
    // A alone (more than a slice), then B (C's aliases would pass a slice), then C to E.
    expect(d1.statements.map((batch) => batch.length)).toEqual([1, 1, 1]);
    expect(d1.statements.map(([statement]) => /BETWEEN (\d+) AND (\d+)/.exec(statement!)!.slice(1).map(Number))).toEqual([
      [1, 1],
      [2, 2],
      [3, 5],
    ]);
    expect(console.log).toHaveBeenCalledWith("Recounted initials 3 to 5 of 5.");
  });

  it("run again writes nothing more: every count is already right", { timeout: 60_000 }, async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const changesBefore = (d1.db!.prepare("SELECT total_changes() AS n").get() as { n: number }).n;
    await recountAllInitials(DEV_DATABASE);
    expect((d1.db!.prepare("SELECT total_changes() AS n").get() as { n: number }).n).toBe(changesBefore);
  });
});
