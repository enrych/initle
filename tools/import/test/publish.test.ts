import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import type { Puzzle } from "../src/batch";
import { batchProblems, publishSql } from "../src/publish";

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
  it("is plain INSERTs only: no OR REPLACE/IGNORE, no seq, no daily_date", () => {
    const sql = publishSql(batch, "Batch test");
    const statements = sql.split("\n").filter((l) => l && !l.startsWith("--"));
    expect(statements).toHaveLength(3);
    for (const s of statements) {
      expect(s).toMatch(/^INSERT INTO puzzles \(id, pack_id, answer, hint, aliases, about, source\) VALUES \(/);
      expect(s).not.toMatch(/\b(OR\s+(REPLACE|IGNORE)|REPLACE\s+INTO|UPDATE|DELETE|seq\b|daily_date)/i);
    }
    expect(statements[2]).toContain("'Schindler''s List'");
    expect(statements[1]).toContain(", NULL, 'wikidata:Q900001');");
  });

  it("applies cleanly on the production schema: ids from next_seq, seq given, guards intact", () => {
    const db = freshDb();
    const before = db.prepare("SELECT id, next_seq, puzzle_count FROM packs WHERE id IN ('movies', 'bollywood') ORDER BY id").all() as {
      id: string;
      next_seq: number;
      puzzle_count: number;
    }[];
    db.exec(publishSql(batch, "Batch test"));
    const rows = db.prepare("SELECT id, pack_id, seq, answer, about, source, daily_date FROM puzzles WHERE source IS NOT NULL ORDER BY pack_id, seq").all();
    const [bolly, movies] = before;
    expect(rows).toEqual([
      { id: `bollywood-${bolly!.next_seq}`, pack_id: "bollywood", seq: bolly!.next_seq, answer: "Dil Chahta Hai Again", about: null, source: "wikidata:Q900001", daily_date: null },
      { id: `movies-${movies!.next_seq}`, pack_id: "movies", seq: movies!.next_seq, answer: "Forrest Gump", about: batch[0]!.about, source: "wikidata:Q134773", daily_date: null },
      { id: `movies-${movies!.next_seq + 1}`, pack_id: "movies", seq: movies!.next_seq + 1, answer: "Schindler's List", about: 'Film about O\'Brien\'s "list".', source: "wikidata:Q483941", daily_date: null },
    ]);
    expect(db.prepare("SELECT puzzle_count FROM packs WHERE id = 'movies'").get()).toEqual({ puzzle_count: movies!.puzzle_count + 2 });
    // Publishing the same batch again is refused by the unique source index, not silently skipped.
    expect(() => db.exec(publishSql([batch[0]!], "again"))).toThrow(/UNIQUE/);
    // A pack that doesn't exist fails the foreign key instead of inserting nothing.
    expect(() => db.exec(publishSql([puzzle({ pack: "nopack", source: "wikidata:Q5" })], "x"))).toThrow();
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
      puzzle({ source: "imdb:tt0109830" }),
      puzzle({ answer: "Forrest  Gump", source: "wikidata:Q3" }),
      puzzle({ source: "wikidata:Q134773", answer: "Other Film Entirely", hint: "1999 film by Someone" }),
      puzzle({ answer: "Long About Here", hint: "2001 film by Someone", about: "x".repeat(201), source: "wikidata:Q4" }),
    ];
    expect(batchProblems(bad)).toEqual([
      'wikidata:Q134773 "Forrest Gump": hint gives away "Forrest"',
      'wikidata:Q2 "Titanic": use at least 2 words',
      'wikidata:Q2 "Titanic": fewer than two words',
      'imdb:tt0109830 "Forrest Gump": bad source',
      'imdb:tt0109830 "Forrest Gump": answer twice in its pack',
      'wikidata:Q3 "Forrest  Gump": not normalised',
      'wikidata:Q3 "Forrest  Gump": answer twice in its pack',
      'wikidata:Q134773 "Other Film Entirely": hint gives away "Film"',
      'wikidata:Q134773 "Other Film Entirely": source twice in the batch',
      'wikidata:Q4 "Long About Here": about over 200 characters',
    ]);
    expect(() => publishSql(bad, "x")).toThrow(/can't be published/);
  });
});
