import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { entitiesSql, removedEntitiesSql } from "../src/names/entities-sql";
import { type EntityClass, ENTITY_CLASSES, OTHER_ENTITY_CLASS } from "../src/names/entity-classes";
import { displayNameOf, type IndexedEntity, indexEntity, type SpellingRules } from "../src/names/indexed-entity";

describe("entities SQL", () => {
  it("keeps every statement under D1's 100 KB, each entity's aliases in one statement", () => {
    const many = Array.from({ length: 1500 }, (_, i) => entityOf(i + 1, `Name ${letters(i)}`, Array.from({ length: 30 }, (_, j) => `Alias ${letters(i)} ${letters(j)}`)));
    const statements = entitiesSql(many);
    for (const statement of statements) expect(Buffer.byteLength(statement)).toBeLessThan(D1_STATEMENT_BYTES);
    const inserts = statements.filter((statement) => statement.includes("INSERT INTO entity_aliases"));
    expect(inserts.length).toBeGreaterThan(1);
    for (const entity of many.slice(0, 50)) expect(inserts.filter((insert) => insert.includes(`(${entity.wikidataId}, '`)).length).toBe(1);
  });

  it("keeps every statement under D1's 100 KB when entities have one alias each", () => {
    const plain = Array.from({ length: 12_000 }, (_, i) => entityOf(100_000_000 + i, `Name ${letters(i)}`, []));
    for (const statement of entitiesSql(plain)) expect(Buffer.byteLength(statement)).toBeLessThan(D1_STATEMENT_BYTES);
  });

  it("refuses an entity with too many aliases for one statement, rather than splitting it", () => {
    const huge = entityOf(30, "United States", Array.from({ length: 3000 }, (_, i) => `Alternate ${letters(i)} ${"x".repeat(i % 40)}`));
    expect(() => entitiesSql([huge])).toThrow(/Q30 has too many aliases/);
  });

  it("writes every entity class, the entity with its class, and every initials set its aliases have", () => {
    const db = migrated();
    apply(db, entitiesSql([{ ...entityOf(8018, "Augustine of Hippo", ["Saint Augustine"]), description: "Bishop and theologian (354–430)", entityClass: "person" }]));
    expect(db.prepare("SELECT name FROM entity_classes ORDER BY id").all().map((row) => row.name)).toEqual(ENTITY_CLASSES);
    expect(db.prepare("SELECT source, wikidata_id, label, description, entity_classes.name AS class_name, wikipedia_views, deleted_at FROM entities JOIN entity_classes ON entity_classes.id = class_id").all()).toEqual([
      { source: "wikidata", wikidata_id: 8018, label: "Augustine of Hippo", description: "Bishop and theologian (354–430)", class_name: "person", wikipedia_views: 7, deleted_at: null },
    ]);
    expect(db.prepare("SELECT initials FROM initials ORDER BY initials").all().map((row) => row.initials)).toEqual(["AOH", "SA"]);
    expect(aliasRows(db).map(({ initials, alias, source }) => ({ initials, alias, source }))).toEqual([
      { initials: "AOH", alias: "Augustine of Hippo", source: "wikidata" },
      { initials: "SA", alias: "Saint Augustine", source: "wikidata" },
    ]);
  });

  it("applied twice leaves the same rows, and an alias that stays keeps its row id", () => {
    const db = migrated();
    const adams = entityOf(42, "Douglas Adams", ["Bop Ad"]);
    apply(db, entitiesSql([adams]));
    const before = aliasRows(db);
    apply(db, entitiesSql([adams]));
    expect(aliasRows(db)).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM entities").get()).toEqual({ n: 1 });
  });

  it("on a new build, updates the entity, removes the aliases no longer made, adds the new ones, and keeps the rest", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Bop Ad", "Douglas noel Adams"])]));
    const [kept] = aliasRows(db).filter((row) => row.match_key === "douglasadams");
    apply(db, entitiesSql([{ ...entityOf(42, "Douglas Adams", ["Douglas Noel Adams", "Doug Adams"]), wikipediaViews: 9, description: "Writer" }]));
    expect(aliasRows(db).map((row) => `${row.initials}:${row.match_key}:${row.alias}:${row.deleted_at === null ? "live" : "removed"}`)).toEqual([
      "BA:bopad:Bop Ad:removed",
      "DA:dougadams:Doug Adams:live",
      "DA:douglasadams:Douglas Adams:live",
      "DNA:douglasnoeladams:Douglas Noel Adams:live",
    ]);
    expect(aliasRows(db).find((row) => row.match_key === "douglasadams")!.id).toBe(kept!.id);
    expect(db.prepare("SELECT wikipedia_views, description FROM entities").get()).toEqual({ wikipedia_views: 9, description: "Writer" });
  });

  it("writes an entity's label first, then its alternate names in the order given, by row id", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(8018, "Augustine of Hippo", ["Saint Augustine", "Aurelius Augustinus", "Augustine"]), entityOf(76, "Barack Obama", ["Barack Hussein Obama"])]));
    const aliases = (label: string) => db.prepare("SELECT alias FROM entity_aliases JOIN entities ON entities.id = entity_id WHERE label = ? ORDER BY entity_aliases.id").all(label).map((row) => row.alias);
    expect(aliases("Augustine of Hippo")).toEqual(["Augustine of Hippo", "Saint Augustine", "Aurelius Augustinus", "Augustine"]);
    expect(aliases("Barack Obama")).toEqual(["Barack Obama", "Barack Hussein Obama"]);
  });
});

describe("what the import never touches", () => {
  it("leaves manual aliases as they are, whether the build makes the same spelling or not", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", [])]));
    addManualAlias(db, 42, "Doug Adams", "DA", "dougadams");
    addManualAlias(db, 42, "Dug Adams", "DA", "dugadams");
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Doug adams"])]));
    expect(aliasRows(db).filter((row) => row.source === "manual").map((row) => [row.alias, row.deleted_at])).toEqual([
      ["Doug Adams", null],
      ["Dug Adams", null],
    ]);
  });

  it("leaves manual entities and their aliases alone", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", [])]));
    db.exec(`INSERT INTO entities (source, label, class_id) SELECT 'manual', 'Douglas Adams', id FROM entity_classes WHERE name = '${OTHER_ENTITY_CLASS}'`);
    const manualId = (db.prepare("SELECT id FROM entities WHERE source = 'manual'").get() as { id: number }).id;
    db.exec(`INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) SELECT ${manualId}, 'Douglas Adams', id, 'douglasadams', 'manual' FROM initials WHERE initials = 'DA'`);
    apply(db, entitiesSql([{ ...entityOf(42, "Douglas Adams", []), wikipediaViews: 99 }]));
    apply(db, removedEntitiesSql([42]));
    expect(db.prepare("SELECT source, wikidata_id, wikipedia_views, deleted_at FROM entities WHERE id = ?").get(manualId)).toEqual({ source: "manual", wikidata_id: null, wikipedia_views: null, deleted_at: null });
    expect(aliasRows(db).filter((row) => row.source === "manual").map((row) => row.deleted_at)).toEqual([null]);
  });

  it("never revives a removed alias, nor rewrites it", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Bop Ad"])]));
    db.exec("UPDATE entity_aliases SET deleted_at = 5 WHERE match_key = 'bopad'");
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Bop ad"])]));
    expect(aliasRows(db).filter((row) => row.match_key === "bopad").map((row) => [row.alias, row.deleted_at])).toEqual([["Bop Ad", 5]]);
  });

  it("never revives a removed entity, and adds no alias to it", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", [])]));
    db.exec("UPDATE entities SET deleted_at = 5");
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Bop Ad"])]));
    expect(db.prepare("SELECT deleted_at FROM entities").get()).toEqual({ deleted_at: 5 });
    expect(aliasRows(db).map((row) => [row.match_key, row.deleted_at])).toEqual([["douglasadams", null]]);
  });
});

describe("publishing a new year's index", () => {
  it("keeps every entity's id, and an entity the batch no longer has keeps its row but its import aliases are removed", () => {
    const db = migrated();
    apply(db, entitiesSql([entityOf(42, "Douglas Adams", ["Bop Ad"]), entityOf(3107, "Arthur Dent", [])]));
    const idsBefore = entityIds(db);
    addManualAlias(db, 3107, "Art Dent", "AD", "artdent");

    apply(db, [...entitiesSql([{ ...entityOf(42, "Douglas Adams", ["Bop Ad"]), wikipediaViews: 9 }, entityOf(5, "Zaphod Beeblebrox", [])]), ...removedEntitiesSql([3107])]);

    const idsAfter = entityIds(db);
    expect(idsAfter.get(42)).toBe(idsBefore.get(42));
    expect(idsAfter.get(3107)).toBe(idsBefore.get(3107));
    expect(idsAfter.has(5)).toBe(true);
    expect(liveAliases(db)).toEqual(["AD:artdent", "BA:bopad", "DA:douglasadams", "ZB:zaphodbeeblebrox"]);
  });
});

describe("a place's short name", () => {
  it("is credited to the best-known place sharing it: Portland, Oregon over Maine, Paris over Paris, Texas", () => {
    const db = migrated();
    apply(db, entitiesSql([placeOf(6106, "Portland, Oregon", 850_974), placeOf(49201, "Portland, Maine", 416_232), placeOf(90, "Paris", 1_762_764), placeOf(830149, "Paris, Texas", 128_742)]));
    expect(bestKnownSpelt(db, "P", "portland")).toEqual({ label: "Portland, Oregon", alias: "Portland" });
    expect(bestKnownSpelt(db, "P", "paris")).toEqual({ label: "Paris", alias: "Paris" });
    expect(bestKnownSpelt(db, "PT", "paristexas")).toEqual({ label: "Paris, Texas", alias: "Paris, Texas" });
  });
});

describe("indexEntity", () => {
  it("shows a title without its disambiguation", () => {
    expect(displayNameOf("Thriller_(album)", "Thriller")).toBe("Thriller");
    expect(displayNameOf("John Smith (footballer)", null)).toBe("John Smith");
    expect(displayNameOf("(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction")).toBe("(I Can't Get No) Satisfaction");
  });

  it("keeps brackets that are part of the name, as the item's label has them", () => {
    expect(displayNameOf("Don't You (Forget About Me)", "Don't You (Forget About Me)")).toBe("Don't You (Forget About Me)");
  });

  it("leaves out an entity whose label has digits, even when an alternate name has none", () => {
    expect(indexEntity(articleOf(1, "Blink-182", ["Blink"]), NO_RULES)).toBeNull();
  });

  it("keeps each spelling once and drops alternate names with digits", () => {
    const entity = indexEntity(articleOf(8337, "Shah Rukh Khan", ["King Khan", "Shahrukh Khan", "shah rukh khan", "SRK 2"]), NO_RULES)!.kept!;
    expect(entity.aliases.map((s) => `${s.initials}:${s.matchKey}`)).toEqual(["SRK:shahrukhkhan", "KK:kingkhan", "SK:shahrukhkhan"]);
  });
});

const D1_STATEMENT_BYTES = 100_000;
const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server", "migrations");
// The names tables' migrations: 0028 and 0029 make the tables 0030 replaces.
const MIGRATIONS = readdirSync(MIGRATIONS_DIR).filter((file) => file >= "0028" && file < "0031");

// No common words and nothing denied: these tests are about the SQL, not the spelling rules.
const NO_RULES: SpellingRules = { words: { common: new Map(), meanings: new Map() }, denied: new Map(), allowedWords: new Map(), tickers: new Map() };
const articleOf = (wikidataId: number, title: string, alternateNames: string[], entityClass: EntityClass = OTHER_ENTITY_CLASS, wikipediaViews = 7) => ({
  wikidataId,
  title,
  description: null,
  entityClass,
  wikidataLabel: title,
  alternateNames,
  mainRedirect: null,
  wikipediaViews,
});
const entityOf = (wikidataId: number, title: string, alternateNames: string[]): IndexedEntity => indexEntity(articleOf(wikidataId, title, alternateNames), NO_RULES)!.kept!;
const placeOf = (wikidataId: number, title: string, views: number) => indexEntity(articleOf(wikidataId, title, [], "city", views), NO_RULES)!.kept!;

/** The best-known live entity an entry names under these initials, with the alias it matched. */
const bestKnownSpelt = (db: DatabaseSync, initials: string, matchKey: string) =>
  db
    .prepare(
      "SELECT e.label, a.alias FROM live_entity_aliases a JOIN entities e ON e.id = a.entity_id JOIN initials i ON i.id = a.initials_id WHERE i.initials = ? AND a.match_key = ? ORDER BY e.wikipedia_views DESC, e.id LIMIT 1",
    )
    .get(initials, matchKey);

/** Letters for a number, so made-up names have no digits: 0 → "A", 27 → "BB". */
const letters = (n: number) => n.toString(26).replace(/./g, (digit) => String.fromCharCode(65 + parseInt(digit, 26)));

function migrated(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) db.exec(readFileSync(join(MIGRATIONS_DIR, migration), "utf8"));
  return db;
}

const apply = (db: DatabaseSync, statements: readonly string[]) => statements.forEach((statement) => db.exec(statement));

function addManualAlias(db: DatabaseSync, wikidataId: number, alias: string, initials: string, matchKey: string): void {
  db.exec(`INSERT INTO initials (initials) VALUES ('${initials}') ON CONFLICT DO NOTHING`);
  db.prepare(
    "INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) SELECT entities.id, ?, initials.id, ?, 'manual' FROM entities, initials WHERE wikidata_id = ? AND initials = ?",
  ).run(alias, matchKey, wikidataId, initials);
}

const entityIds = (db: DatabaseSync) =>
  new Map((db.prepare("SELECT wikidata_id, id FROM entities").all() as { wikidata_id: number; id: number }[]).map((row) => [row.wikidata_id, row.id]));

type AliasRow = { id: number; initials: string; match_key: string; alias: string; source: string; deleted_at: number | null };
const aliasRows = (db: DatabaseSync) =>
  db
    .prepare("SELECT a.id, i.initials, a.match_key, a.alias, a.source, a.deleted_at FROM entity_aliases a JOIN initials i ON i.id = a.initials_id ORDER BY i.initials, a.match_key")
    .all() as AliasRow[];

const liveAliases = (db: DatabaseSync) =>
  (db.prepare("SELECT i.initials, a.match_key FROM live_entity_aliases a JOIN initials i ON i.id = a.initials_id ORDER BY i.initials, a.match_key").all() as { initials: string; match_key: string }[]).map(
    (row) => `${row.initials}:${row.match_key}`,
  );
