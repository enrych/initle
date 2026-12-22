import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Puzzle } from "../src/batch";
import { barProblems, batchProblems, publishSql } from "../src/publish";

const puzzle = (over: Partial<Puzzle> = {}): Puzzle => ({
  pack: "movies",
  answer: "Forrest Gump",
  hint: "1994 film by Robert Zemeckis",
  about: "1994 American comedy-drama film directed by Robert Zemeckis.",
  aliases: [],
  source: "wikidata:Q134773",
  sitelinks: 90,
  year: 1994,
  ...over,
});
const batch = [
  puzzle(),
  puzzle({ pack: "bollywood", answer: "Dil Chahta Hai Again", hint: "2001 Hindi film by Farhan Akhtar", about: null, source: "wikidata:Q900001" }),
  puzzle({ answer: "Schindler's List", hint: "1993 film by Steven Spielberg", about: "Film about O'Brien's \"list\".", source: "wikidata:Q483941" }),
];

/** The production schema: every migration of apps/server, in order (D1 is SQLite). */
function freshDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const dir = join(import.meta.dirname, "..", "..", "..", "apps", "server", "migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  return db;
}

describe("publishSql", () => {
  it("is guarded INSERTs, then popularity updates by id: no OR REPLACE/IGNORE, no seq, no daily_date, no DELETE", () => {
    const sql = publishSql(batch, "Batch test", [{ pack: "movies", id: "movies-1", sitelinks: 75 }]);
    const statements = sql.split("\n").filter((l) => l && !l.startsWith("--"));
    expect(statements).toHaveLength(4);
    for (const s of statements.slice(0, 3)) {
      expect(s).toMatch(/^INSERT INTO puzzles \(id, pack_id, answer, hint, aliases, about, source, imdb_id, popularity, initials\) SELECT .* WHERE NOT EXISTS \(SELECT 1 FROM puzzles WHERE source = 'wikidata:Q\d+'\);$/);
    }
    for (const s of statements) expect(s).not.toMatch(/\b(OR\s+(REPLACE|IGNORE)|REPLACE\s+INTO|DELETE|seq\b|daily_date)/i);
    expect(statements[0]).toContain("SELECT 'movies-134773', 'movies', 'Forrest Gump',");
    expect(statements[0]).toContain(", 'wikidata:Q134773', NULL, 90, 'F G' WHERE");
    expect(statements[2]).toContain("'Schindler''s List'");
    expect(statements[1]).toContain(", NULL, 'wikidata:Q900001', NULL, 90, 'D C H A' WHERE");
    expect(statements[3]).toBe("UPDATE puzzles SET popularity = 75 WHERE id = 'movies-1' AND popularity <> 75;");
  });

  it("applies on the production schema: ids from the item, popularity and initials kept, only titles at the bar numbered; re-runs add nothing", () => {
    const db = freshDb();
    const packRow = (id: string) => db.prepare("SELECT next_seq, puzzle_count FROM packs WHERE id = ?").get(id) as { next_seq: number; puzzle_count: number };
    const before = packRow("movies");
    const curated = db.prepare("SELECT id FROM puzzles WHERE pack_id = 'movies' ORDER BY seq LIMIT 2").all() as { id: string }[];
    const lowly = puzzle({ answer: "Quiet Little Picture", hint: "2010 film by Somebody Else", about: null, source: "wikidata:Q777", sitelinks: 12 });
    const refresh = [
      { pack: "movies", id: curated[0]!.id, source: "wikidata:Q1001", sitelinks: 75 },
      { pack: "movies", id: curated[1]!.id, source: "wikidata:Q1002", sitelinks: 5 },
    ];
    const sql = publishSql([...batch, lowly], "Batch test", refresh);
    db.exec(sql);
    const rows = db.prepare("SELECT id, pack_id, seq, answer, source, popularity, initials, daily_date FROM puzzles WHERE source IS NOT NULL ORDER BY pack_id, id").all();
    expect(rows).toEqual([
      { id: "bollywood-900001", pack_id: "bollywood", seq: expect.any(Number), answer: "Dil Chahta Hai Again", source: "wikidata:Q900001", popularity: 90, initials: "D C H A", daily_date: null },
      { id: "movies-134773", pack_id: "movies", seq: before.next_seq, answer: "Forrest Gump", source: "wikidata:Q134773", popularity: 90, initials: "F G", daily_date: null },
      { id: "movies-483941", pack_id: "movies", seq: before.next_seq + 1, answer: "Schindler's List", source: "wikidata:Q483941", popularity: 90, initials: "S L", daily_date: null },
      // Below the movies bar (40): in the table (Daily 2.0's accepted answers), never drawn.
      { id: "movies-777", pack_id: "movies", seq: null, answer: "Quiet Little Picture", source: "wikidata:Q777", popularity: 12, initials: "Q L P", daily_date: null },
    ]);
    // The curated ones get their sitelinks: one stays at the bar, one drops below it (uncounted, its number kept).
    const popularity = (id: string) => (db.prepare("SELECT popularity FROM puzzles WHERE id = ?").get(id) as { popularity: number }).popularity;
    expect([popularity(curated[0]!.id), popularity(curated[1]!.id)]).toEqual([75, 5]);
    expect(packRow("movies")).toEqual({ next_seq: before.next_seq + 2, puzzle_count: before.puzzle_count + 2 - 1 });
    // The same file again (a re-run, or a part applied twice) changes nothing.
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM puzzles").get() as { n: number }).n;
    const n = count();
    db.exec(sql);
    expect(count()).toBe(n);
    expect(packRow("movies")).toEqual({ next_seq: before.next_seq + 2, puzzle_count: before.puzzle_count + 1 });
    // A pack that doesn't exist fails the foreign key instead of inserting nothing.
    expect(() => db.exec(publishSql([puzzle({ pack: "nopack", source: "wikidata:Q5" })], "x"))).toThrow();
  });

  it("keys a title by its IMDb id, alone or beside its source: its id, the column and the guard", () => {
    const imdbOnly = puzzle({ pack: "bollywood", answer: "Pyaar Ki Raah", hint: "1985 Hindi film by Ravi Mehra", about: null, source: null, imdbId: "tt0100001", sitelinks: 12 });
    const both = puzzle({ pack: "bollywood", answer: "Dil Ki Baat", hint: "1990 Hindi film by Ravi Mehra", about: null, source: "wikidata:Q900002", imdbId: "tt0100002" });
    const [first, second] = publishSql([imdbOnly, both], "x").split("\n").filter((l) => l.startsWith("INSERT"));
    expect(first).toContain("SELECT 'bollywood-1000000100001', 'bollywood', 'Pyaar Ki Raah',");
    expect(first).toContain(", NULL, NULL, 'tt0100001', 12, 'P K R' WHERE NOT EXISTS (SELECT 1 FROM puzzles WHERE imdb_id = 'tt0100001');");
    expect(second).toContain("SELECT 'bollywood-900002',");
    expect(second).toContain("WHERE NOT EXISTS (SELECT 1 FROM puzzles WHERE source = 'wikidata:Q900002' OR imdb_id = 'tt0100002');");
  });

  it("applies IMDb-keyed titles on the production schema, and skips one D1 has by its IMDb id", () => {
    const db = freshDb();
    const imdbOnly = puzzle({ pack: "bollywood", answer: "Pyaar Ki Raah", hint: "1985 Hindi film by Ravi Mehra", about: null, source: null, imdbId: "tt0100001" });
    db.exec(publishSql([imdbOnly], "x"));
    const again = { ...imdbOnly, answer: "Pyaar Ki Raah Again" };
    db.exec(publishSql([again], "x"));
    expect(db.prepare("SELECT id, source, imdb_id, answer FROM puzzles WHERE imdb_id IS NOT NULL").all()).toEqual([
      { id: "bollywood-1000000100001", source: null, imdb_id: "tt0100001", answer: "Pyaar Ki Raah" },
    ]);
  });

  it("refuses a pack with no bar (every title would be played) or one D1 doesn't have", () => {
    const bars = new Map([["movies", 40], ["idioms", 0]]);
    expect(barProblems(batch.slice(0, 1), bars)).toEqual([]);
    expect(barProblems([puzzle({ pack: "idioms" }), puzzle({ pack: "bollywood" })], bars)).toEqual([
      `Pack "idioms" has no bar (packs.min_popularity is 0): every title imported would be played. Set it first: UPDATE packs SET min_popularity = <sitelinks> WHERE id = 'idioms'`,
      `Pack "bollywood" isn't in D1.`,
    ]);
  });

  it("puzzles.source (migration 0018) takes only 'wikidata:Q<n>' or NULL", () => {
    const db = freshDb();
    const add = (n: number, source: string | null) =>
      db.prepare("INSERT INTO puzzles (id, pack_id, answer, hint, source) VALUES (?, 'movies', ?, 'a hint', ?)").run(`movies-${900000 + n}`, `Answer Number ${n}`, source);
    add(1, "wikidata:Q42");
    add(2, null);
    add(3, null);
    for (const bad of ["", "wikidata:", "wikidata:Q", "wikidata:Q0", "wikidata:Q012", "wikidata:Q12a", "wikidata:q12", "wikidata:Q1 2", "Q42", "imdb:tt0111161", " wikidata:Q42"]) {
      expect(() => add(4, bad), JSON.stringify(bad)).toThrow(/CHECK/);
    }
    expect(() => add(5, "wikidata:Q42")).toThrow(/UNIQUE/);
  });

  it("refuses a batch with problems", () => {
    expect(batchProblems(batch)).toEqual([]);
    const bad = [
      puzzle({ hint: "Forrest and friends" }),
      puzzle({ answer: "Titanic", source: "wikidata:Q2" }),
      puzzle({ source: "wikidata:Q109830" }),
      puzzle({ answer: "Forrest  Gump", source: "wikidata:Q3" }),
      puzzle({ source: "wikidata:Q134773", answer: "Other Film Entirely", hint: "1999 film by Someone" }),
      puzzle({ answer: "Long About Here", hint: "2001 film by Someone", about: "x".repeat(201), source: "wikidata:Q4" }),
    ];
    expect(batchProblems(bad)).toEqual([
      'wikidata:Q134773 "Forrest Gump": hint gives away an answer word (Forrest)',
      'wikidata:Q2 "Titanic": use at least 2 words',
      'wikidata:Q109830 "Forrest Gump": answer twice in its pack',
      'wikidata:Q3 "Forrest  Gump": not normalised',
      'wikidata:Q3 "Forrest  Gump": answer twice in its pack',
      'wikidata:Q134773 "Other Film Entirely": hint gives away an answer word (Film)',
      'wikidata:Q134773 "Other Film Entirely": source or IMDb id twice in the batch',
      'wikidata:Q4 "Long About Here": about over 200 characters',
    ]);
    expect(() => publishSql(bad, "x")).toThrow(/can't be published/);
    const imdbTwice = [puzzle({ source: null, imdbId: "tt01" }), puzzle({ answer: "Other Picture Twice", hint: "1999 film by Someone", source: "wikidata:Q9", imdbId: "tt01" })];
    expect(batchProblems(imdbTwice)).toEqual(['wikidata:Q9 "Other Picture Twice": source or IMDb id twice in the batch']);
  });
});
