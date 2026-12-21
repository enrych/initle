import { describe, expect, it } from "vitest";
import type { Puzzle } from "../src/batch";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { alreadyInD1 } from "../src/review";

const puzzle = (qid: string, answer: string): Puzzle => ({ pack: "movies", answer, hint: "film by Someone", about: null, aliases: [], source: `wikidata:${qid}`, sitelinks: 50, year: 1994 });

describe("recheck", () => {
  it("finds a batch's puzzles that D1 has since (publish recheck)", () => {
    const puzzles = [puzzle("Q102", "Forrest Gump"), puzzle("Q106", "Jurassic Park"), puzzle("Q100", "A Star Is Born"), puzzle("Q103", "The Godfather")];
    const now = indexPuzzlesInD1([
      { pack: "movies", id: "movies-9", answer: "forrest gump", aliases: [], source: null },
      { pack: "movies", id: "movies-10", answer: "Other Thing", aliases: [], source: "wikidata:Q106" },
      { pack: "books", id: "books-3", answer: "The Godfather", aliases: [], source: null },
      // A source is unique across packs: one another pack has is found too.
      { pack: "worldmovies", id: "worldmovies-100", answer: "Some Other Title", aliases: [], source: "wikidata:Q100" },
    ]);
    expect([...alreadyInD1(puzzles, now)]).toEqual([
      ["wikidata:Q102", "movies-9"],
      ["wikidata:Q106", "movies-10"],
      ["wikidata:Q100", "worldmovies-100"],
    ]);
  });
});
