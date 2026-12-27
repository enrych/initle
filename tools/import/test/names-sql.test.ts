import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { displayNameOf, indexName, type NameDetails, type SpellingRules } from "../src/names/indexed-name";
import { OTHER_KIND } from "../src/names/name-kinds";
import { namesSql } from "../src/names/names-sql";
import { unlistSql } from "../src/names/publish";

describe("names SQL", () => {
  it("keeps every statement under D1's 100 KB, each name's spellings in one statement", () => {
    const many = Array.from({ length: 1500 }, (_, i) => nameOf(i + 1, `Name ${letters(i)}`, Array.from({ length: 30 }, (_, j) => `Alias ${letters(i)} ${letters(j)}`)));
    const statements = namesSql(many);
    for (const statement of statements) expect(Buffer.byteLength(statement)).toBeLessThan(D1_STATEMENT_BYTES);
    const inserts = statements.filter((statement) => statement.includes("INSERT INTO name_spellings"));
    expect(inserts.length).toBeGreaterThan(1);
    for (const name of many.slice(0, 50)) expect(inserts.filter((insert) => insert.includes(`, ${name.wikidataId}, '`)).length).toBe(1);
  });

  it("keeps every statement under D1's 100 KB when names have one spelling each", () => {
    const plain = Array.from({ length: 12_000 }, (_, i) => nameOf(100_000_000 + i, `Name ${letters(i)}`, []));
    for (const statement of namesSql(plain)) expect(Buffer.byteLength(statement)).toBeLessThan(D1_STATEMENT_BYTES);
  });

  it("refuses a name with too many spellings for one statement, rather than splitting it", () => {
    const huge = nameOf(30, "United States", Array.from({ length: 3000 }, (_, i) => `Alternate ${letters(i)} ${"x".repeat(i % 40)}`));
    expect(() => namesSql([huge])).toThrow(/Q30 has too many spellings/);
  });

  it("applied twice leaves the same rows, and a spelling that stays keeps its row id", () => {
    const db = migrated();
    const adams = nameOf(42, "Douglas Adams", ["Bop Ad"]);
    apply(db, namesSql([adams]));
    const before = spellingRows(db);
    apply(db, namesSql([adams]));
    expect(spellingRows(db)).toEqual(before);
    expect(db.prepare("SELECT wikidata_id, name, fame FROM names").all()).toEqual([{ wikidata_id: 42, name: "Douglas Adams", fame: 7 }]);
  });

  it("on a new build, deletes the spellings no longer made, adds the new ones, and keeps the rest", () => {
    const db = migrated();
    apply(db, namesSql([nameOf(42, "Douglas Adams", ["Bop Ad"])]));
    const [kept] = spellingRows(db).filter((row) => row.match_key === "douglasadams");
    const rebuilt = nameOf(42, "Douglas Adams", ["Douglas Noel Adams"]);
    apply(db, namesSql([{ ...rebuilt, fame: 9, spellings: rebuilt.spellings.map((s) => ({ ...s, fame: s.spelling === rebuilt.name ? 9 : 2 })) }]));
    expect(spellingRows(db).map((row) => `${row.initials}:${row.match_key}`)).toEqual(["DA:douglasadams", "DNA:douglasnoeladams"]);
    expect(spellingRows(db).find((row) => row.match_key === "douglasadams")!.id).toBe(kept!.id);
    expect(db.prepare("SELECT fame FROM names").get()).toEqual({ fame: 9 });
    expect(db.prepare("SELECT match_key, fame FROM name_spellings ORDER BY match_key").all()).toEqual([
      { match_key: "douglasadams", fame: 9 },
      { match_key: "douglasnoeladams", fame: 2 },
    ]);
  });
});

describe("what the reveal shows", () => {
  it("writes each name's details and each spelling as written, and rewrites them on the next build", () => {
    const db = migrated();
    const details: NameDetails = { description: "Bishop and theologian (354–430)", kind: "person", year: 354, country: "DZ" };
    apply(db, namesSql([{ ...nameOf(8018, "Augustine of Hippo", ["Saint Augustine"]), details }]));
    expect(db.prepare("SELECT description, kinds.name AS kind, year, country FROM names JOIN kinds ON kinds.id = names.kind_id").get()).toEqual(details);
    expect(db.prepare("SELECT match_key, spelling FROM name_spellings ORDER BY match_key").all()).toEqual([
      { match_key: "augustineofhippo", spelling: "Augustine of Hippo" },
      { match_key: "saintaugustine", spelling: "Saint Augustine" },
    ]);
    apply(db, namesSql([nameOf(8018, "Augustine of Hippo", ["Saint augustine"])]));
    expect(db.prepare("SELECT description, kinds.name AS kind, year, country FROM names JOIN kinds ON kinds.id = names.kind_id").get()).toEqual({ ...NO_DETAILS });
    expect(db.prepare("SELECT spelling FROM name_spellings WHERE match_key = 'saintaugustine'").get()).toEqual({ spelling: "Saint augustine" });
  });
});

describe("the order of a name's spellings", () => {
  it("is its own name first, then its alternate names in the order given (best known first), by row id", () => {
    const db = migrated();
    apply(db, namesSql([nameOf(8018, "Augustine of Hippo", ["Saint Augustine", "Aurelius Augustinus", "Augustine"]), nameOf(76, "Barack Obama", ["Barack Hussein Obama"])]));
    const spellings = (name: string) => db.prepare("SELECT spelling FROM name_spellings JOIN names ON names.id = name_id WHERE names.name = ? ORDER BY name_spellings.id").all(name).map((row) => row.spelling);
    expect(spellings("Augustine of Hippo")).toEqual(["Augustine of Hippo", "Saint Augustine", "Aurelius Augustinus", "Augustine"]);
    expect(spellings("Barack Obama")).toEqual(["Barack Obama", "Barack Hussein Obama"]);
  });
});

describe("publishing a new year's index", () => {
  it("keeps every name's id, and a name the batch no longer has keeps its row and its finds but loses its spellings", () => {
    const db = migrated();
    db.exec("CREATE TABLE finds (name_id INTEGER NOT NULL REFERENCES names (id) ON DELETE RESTRICT)");
    apply(db, namesSql([nameOf(42, "Douglas Adams", ["Bop Ad"]), nameOf(3107, "Arthur Dent", [])]));
    const idsBefore = nameIds(db);
    db.exec(`INSERT INTO finds (name_id) VALUES (${idsBefore.get(3107)})`);

    apply(db, [...namesSql([{ ...nameOf(42, "Douglas Adams", ["Bop Ad"]), fame: 9 }, nameOf(5, "Zaphod Beeblebrox", [])]), unlistSql([3107])]);

    const idsAfter = nameIds(db);
    expect(idsAfter.get(42)).toBe(idsBefore.get(42));
    expect(idsAfter.get(3107)).toBe(idsBefore.get(3107));
    expect(idsAfter.has(5)).toBe(true);
    expect(db.prepare("SELECT name_id FROM finds").all()).toEqual([{ name_id: idsBefore.get(3107) }]);
    expect(spellingRows(db).map((row) => `${row.initials}:${row.match_key}`)).toEqual(["BA:bopad", "DA:douglasadams", "ZB:zaphodbeeblebrox"]);
  });
});

const D1_STATEMENT_BYTES = 100_000;
const MIGRATIONS = ["0028_names_index.sql", "0029_name_spellings_fame.sql", "0037_names_spelling_description.sql"].map((file) => join(import.meta.dirname, "..", "..", "..", "apps", "server", "migrations", file));

const NO_DETAILS = { description: null, kind: OTHER_KIND, year: null, country: null };
// No common words and nothing denied: these tests are about the SQL, not the spelling rules.
const NO_RULES: SpellingRules = { words: { common: new Map(), meanings: new Map() }, denied: new Map(), allowedWords: new Map(), tickers: new Map() };
const nameOf = (wikidataId: number, title: string, aliases: string[]) => indexName({ wikidataId, title, details: NO_DETAILS, label: title, aliases, mainRedirect: null, fame: 7, redirectViews: new Map() }, NO_RULES)!.kept!;

const placeOf = (wikidataId: number, title: string, fame: number) =>
  indexName({ wikidataId, title, details: { ...NO_DETAILS, kind: "city" }, label: title, aliases: [], mainRedirect: null, fame, redirectViews: new Map() }, NO_RULES)!.kept!;

/** The server's lookup of the name credited for a spelling (NAMES_INDEX.mostFamousSpelt): the most famous name spelt so. */
const mostFamousSpelt = (db: DatabaseSync, initials: string, matchKey: string) =>
  db
    .prepare(
      "SELECT n.name, COALESCE(s.spelling, n.name) AS spelling FROM name_spellings s JOIN names n ON n.id = s.name_id WHERE s.initials = ? AND s.match_key = ? ORDER BY n.fame DESC, n.id LIMIT 1",
    )
    .get(initials, matchKey);

/** Letters for a number, so made-up names have no digits: 0 → "A", 27 → "BB". */
const letters = (n: number) => n.toString(26).replace(/./g, (digit) => String.fromCharCode(65 + parseInt(digit, 26)));

function migrated(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) db.exec(readFileSync(migration, "utf8"));
  return db;
}

const apply = (db: DatabaseSync, statements: readonly string[]) => statements.forEach((statement) => db.exec(statement));

const nameIds = (db: DatabaseSync) =>
  new Map((db.prepare("SELECT wikidata_id, id FROM names").all() as { wikidata_id: number; id: number }[]).map((row) => [row.wikidata_id, row.id]));

const spellingRows = (db: DatabaseSync) =>
  db.prepare("SELECT id, initials, match_key FROM name_spellings ORDER BY initials, match_key").all() as { id: number; initials: string; match_key: string }[];

describe("a place's short name in the index", () => {
  it("credits the best-known place of a shared short name: Portland, Oregon over Maine, Paris over Paris, Texas", () => {
    const db = migrated();
    apply(db, namesSql([placeOf(6106, "Portland, Oregon", 850_974), placeOf(49201, "Portland, Maine", 416_232), placeOf(90, "Paris", 1_762_764), placeOf(830149, "Paris, Texas", 128_742)]));
    expect(mostFamousSpelt(db, "P", "portland")).toEqual({ name: "Portland, Oregon", spelling: "Portland" });
    expect(mostFamousSpelt(db, "P", "paris")).toEqual({ name: "Paris", spelling: "Paris" });
    expect(mostFamousSpelt(db, "PT", "paristexas")).toEqual({ name: "Paris, Texas", spelling: "Paris, Texas" });
  });
});

describe("indexName", () => {
  it("shows a title without its disambiguation", () => {
    expect(displayNameOf("Thriller_(album)", "Thriller")).toBe("Thriller");
    expect(displayNameOf("John Smith (footballer)", null)).toBe("John Smith");
    expect(displayNameOf("(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction")).toBe("(I Can't Get No) Satisfaction");
  });

  it("keeps brackets that are part of the name, as the item's label has them", () => {
    expect(displayNameOf("Don't You (Forget About Me)", "Don't You (Forget About Me)")).toBe("Don't You (Forget About Me)");
  });

  it("leaves out a name with digits, even when an alternate name has none", () => {
    expect(indexName({ wikidataId: 1, title: "Blink-182", details: NO_DETAILS, label: "Blink-182", aliases: ["Blink"], mainRedirect: null, fame: 1, redirectViews: new Map() }, NO_RULES)).toBeNull();
  });

  it("keeps each spelling once and drops alternate names with digits", () => {
    const name = indexName({ wikidataId: 8337, title: "Shah Rukh Khan", details: NO_DETAILS, label: "Shah Rukh Khan", aliases: ["King Khan", "Shahrukh Khan", "shah rukh khan", "SRK 2"], mainRedirect: null, fame: 1, redirectViews: new Map() }, NO_RULES)!.kept!;
    expect(name.spellings.map((s) => `${s.initials}:${s.matchKey}`)).toEqual(["SRK:shahrukhkhan", "KK:kingkhan", "SK:shahrukhkhan"]);
  });
});
