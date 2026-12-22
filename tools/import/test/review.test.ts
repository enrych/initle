import { describe, expect, it } from "vitest";
import type { Puzzle } from "../src/batch";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { alreadyInD1 } from "../src/review";

const puzzle = (qid: string, answer: string): Puzzle => ({ pack: "movies", answer, hint: "film by Someone", about: null, aliases: [], source: `wikidata:${qid}`, sitelinks: 50, year: 1994 });

describe("recheck", () => {
  it("finds a batch's puzzles that D1 has since (publish recheck)", () => {
    const puzzles = [puzzle("Q102", "Forrest Gump"), puzzle("Q106", "Jurassic Park"), puzzle("Q100", "A Star Is Born"), puzzle("Q103", "The Godfather")];
    const now = indexPuzzlesInD1([
      { pack: "movies", id: "movies-9", answer: "forrest gump", hint: "1994 film by Someone", aliases: [], source: null, imdbId: null },
      { pack: "movies", id: "movies-10", answer: "Other Thing", hint: "1994 film by Someone", aliases: [], source: "wikidata:Q106", imdbId: null },
      { pack: "books", id: "books-3", answer: "The Godfather", hint: "1994 film by Someone", aliases: [], source: null, imdbId: null },
      // A source is unique across packs: one another pack has is found too.
      { pack: "worldmovies", id: "worldmovies-100", answer: "Some Other Title", hint: "1994 film by Someone", aliases: [], source: "wikidata:Q100", imdbId: null },
    ]);
    expect([...alreadyInD1(puzzles, now)]).toEqual([
      ["wikidata:Q102", "movies-9"],
      ["wikidata:Q106", "movies-10"],
      ["wikidata:Q100", "worldmovies-100"],
    ]);
  });

  it("finds a title by its IMDb id too, in any pack, keyed by its source else its IMDb id", () => {
    const tmdb = (imdbId: string, source: string | null, answer: string): Puzzle => ({ ...puzzle("Q1", answer), pack: "bollywood", source, imdbId });
    const puzzles = [tmdb("tt01", null, "Pyaar Ki Raah"), tmdb("tt02", "wikidata:Q7", "Dil Ki Baat"), tmdb("tt03", null, "Naya Din")];
    const now = indexPuzzlesInD1([
      { pack: "worldmovies", id: "worldmovies-5", answer: "Love's Road", hint: "1985 film by Ravi Mehra", aliases: [], source: null, imdbId: "tt01" },
      { pack: "bollywood", id: "bollywood-1000000000002", answer: "Dil Ki Baat", hint: "1990 Hindi film by Ravi Mehra", aliases: [], source: null, imdbId: "tt02" },
    ]);
    expect([...alreadyInD1(puzzles, now)]).toEqual([
      ["imdb:tt01", "worldmovies-5"],
      ["wikidata:Q7", "bollywood-1000000000002"],
    ]);
  });
});
