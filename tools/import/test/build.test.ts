import { puzzleProblem } from "@initle/core";
import { describe, expect, it } from "vitest";
import { buildBatch, popularityRefresh } from "../src/build";
import type { PuzzleInD1 } from "../src/d1";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { findPack } from "../src/packs";
import { batchProblems } from "../src/publish";
import { makeAbout, makeHint, normaliseTitle } from "../src/puzzle";
import type { LoadedTitles, Title } from "../src/title";

/** A Wikidata title: `qid` is its item, `sitelinks` its popularity. */
const item = ({ qid, sitelinks = 50, ...over }: Partial<Title> & { qid: string; label: string; sitelinks?: number }): Title => ({
  source: `wikidata:${qid}`,
  imdbId: null,
  popularity: sitelinks,
  description: null,
  year: 1994,
  creators: ["Robert Zemeckis"],
  fallback: [],
  types: ["Q11424"],
  ...over,
});
/** A TMDB title: keyed by its IMDb id, and its Wikidata item when TMDB knows it. */
const film = (imdbId: string, label: string, over: Partial<Title> = {}): Title => ({
  ...item({ qid: "Q1", label, creators: ["Ravi Mehra"], fallback: ["Asha Rao"], types: [] }),
  source: null,
  imdbId,
  ...over,
});
const movies = findPack("movies");
const bollywood = findPack("bollywood");
const loaded = (titles: Title[]): LoadedTitles => ({ fetchedAt: "2026-12-01T00:00:00.000Z", titles });
type InD1 = Omit<PuzzleInD1, "pack" | "hint" | "imdbId"> & Partial<Pick<PuzzleInD1, "hint" | "imdbId">>;
const inPack = (pack: string, puzzles: InD1[]): PuzzleInD1[] => puzzles.map((p) => ({ hint: "film by Someone", imdbId: null, ...p, pack }));
const inMovies = (puzzles: InD1[]) => inPack("movies", puzzles);

/** The movies pack's puzzles and rejects, built in `thisYear` from `items` with `existing` in D1. */
function buildMovies(items: Title[], existing: InD1[], { threshold, limit, thisYear = 2026 }: { threshold: number; limit?: number; thisYear?: number }) {
  const input = { packs: [{ pack: movies, loaded: loaded(items) }], inD1: indexPuzzlesInD1(inMovies(existing)) };
  return buildBatch("b", new Date(`${thisYear}-06-01T00:00:00.000Z`), input, { threshold, limit });
}

describe("normaliseTitle", () => {
  it("tidies quotes, spacing and disambiguations", () => {
    expect(normaliseTitle("  Schindler’s   List ")).toEqual({ ok: true, value: "Schindler's List" });
    expect(normaliseTitle("Sholay (1975 film)")).toEqual({ ok: false, reason: "use at least 2 words" });
    expect(normaliseTitle("Mughal-e-Azam (film)")).toEqual({ ok: false, reason: "use at least 2 words" });
    expect(normaliseTitle("Dilwale Dulhania Le Jayenge (film)")).toEqual({ ok: true, value: "Dilwale Dulhania Le Jayenge" });
    expect(normaliseTitle('The "Real" Thing')).toEqual({ ok: true, value: "The Real Thing" });
    expect(normaliseTitle("Mission: Impossible")).toEqual({ ok: true, value: "Mission: Impossible" });
    expect(normaliseTitle("Amélie Poulain")).toEqual({ ok: true, value: "Amélie Poulain" });
    expect(normaliseTitle("(You Drive Me) Crazy (song)")).toEqual({ ok: true, value: "(You Drive Me) Crazy" });
  });

  it("needs two or more words", () => {
    expect(normaliseTitle("Titanic").ok).toBe(false);
    expect(normaliseTitle("Spider-Man").ok).toBe(false);
    expect(normaliseTitle("Forrest Gump").ok).toBe(true);
    expect(normaliseTitle("Star Wars: Episode IV – A New Hope").ok).toBe(true);
  });

  it("keeps romanised titles only and the game's limits", () => {
    expect(normaliseTitle("शोले फ़िल्म")).toEqual({ ok: false, reason: "not romanised" });
    expect(normaliseTitle("Kabhi खुशी")).toEqual({ ok: false, reason: "not romanised" });
    expect(normaliseTitle("M*A*S*H Season")).toEqual({ ok: false, reason: "unsupported characters" });
    const nineWords = "Night at the Museum: Battle of the Smithsonian Again";
    expect(normaliseTitle(nineWords).ok).toBe(false);
    const blockedWord = "Fucking Åmål";
    expect(normaliseTitle(blockedWord).ok).toBe(false);
    // Two words for the board, but no letter D1's initials check can see (migration 0020): publish would refuse it.
    expect(normaliseTitle("Éé Óó")).toEqual({ ok: false, reason: "no plain letter or digit (no initials)" });
  });
});

describe("hints", () => {
  it("names the year, kind and creator", () => {
    expect(makeHint(movies, item({ qid: "Q134773", label: "Forrest Gump" }), "Forrest Gump")).toEqual({ ok: true, value: "1994 film by Robert Zemeckis" });
    const sholay = item({ qid: "Q1", label: "Sholay Two", year: 1975, creators: ["Ramesh Sippy"] });
    expect(makeHint(findPack("bollywood"), sholay, "Sholay Two")).toEqual({ ok: true, value: "1975 Hindi film by Ramesh Sippy" });
    const twoDirectors = item({ qid: "Q2", label: "The Matrix", year: 1999, creators: ["Lana Wachowski", "Lilly Wachowski"] });
    expect(makeHint(movies, twoDirectors, "The Matrix")).toEqual({ ok: true, value: "1999 film by Lana Wachowski and Lilly Wachowski" });
    const book = item({ qid: "Q3", label: "To Kill a Mockingbird", year: 1960, creators: ["Harper Lee"], types: ["Q7725634", "Q8261"] });
    expect(makeHint(findPack("books"), book, "To Kill a Mockingbird")).toEqual({ ok: true, value: "1960 novel by Harper Lee" });
  });

  it("never gives an answer word away: tries the next creator, then the fallback, then rejects", () => {
    const selfTitled = item({ qid: "Q4", label: "Tyler Perry's Madea", creators: ["Tyler Perry"] });
    expect(makeHint(movies, selfTitled, "Tyler Perry's Madea")).toEqual({ ok: false, reason: "hint gives away an answer word", detail: "Tyler" });
    const two = item({ qid: "Q5", label: "Spike Story", creators: ["Ann Lee", "Spike Jonze"] });
    expect(makeHint(movies, two, "Spike Story")).toEqual({ ok: true, value: "1994 film by Ann Lee" });
    const tv = item({ qid: "Q6", label: "Gilligan Island", creators: ["Vince Gilligan"], fallback: ["CBS"] });
    expect(makeHint(findPack("tv"), tv, "Gilligan Island")).toEqual({ ok: true, value: "1994 TV series on CBS" });
    const film = item({ qid: "Q7", label: "Film Stars Forever", creators: ["Paul McGuigan"] });
    expect(makeHint(movies, film, "Film Stars Forever").ok).toBe(false);
    expect(makeHint(movies, item({ qid: "Q8", label: "No One", creators: [] }), "No One")).toEqual({ ok: false, reason: "no creator to name in the hint" });
  });

  it("skips non-romanised creator names and every generated hint passes the game's check", () => {
    const it2 = item({ qid: "Q9", label: "Mother India", creators: ["महबूब ख़ान", "Mehboob Khan"] });
    const hint = makeHint(findPack("bollywood"), it2, "Mother India");
    expect(hint).toEqual({ ok: true, value: "1994 Hindi film by Mehboob Khan" });
    if (hint.ok) expect(puzzleProblem("Mother India", hint.value)).toBeNull();
  });

  it("writes an about line from the description, unless it adds nothing or gives the answer away", () => {
    expect(makeAbout("1994 American comedy-drama film directed by Robert Zemeckis", "Forrest Gump", "1994 film by Robert Zemeckis")).toBe(
      "1994 American comedy-drama film directed by Robert Zemeckis.",
    );
    expect(makeAbout("1994 film by Robert Zemeckis", "Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
    expect(makeAbout("1994 American film directed by Robert Zemeckis", "Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
    expect(makeAbout("1994 Paramount Pictures film", "Forrest Gump", "1994 film by Robert Zemeckis")).toBe("1994 Paramount Pictures film.");
    expect(makeAbout("film about Forrest Gump", "Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
    expect(makeAbout("film", "Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
    // At most 200 characters (migration 0017), the full stop included.
    const long = `Paramount comedy drama ${"x".repeat(200 - 24)}`;
    expect(makeAbout(long, "Forrest Gump", "1994 film by Robert Zemeckis")).toHaveLength(200);
    expect(makeAbout(`${long}y`, "Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
  });
});

describe("building a pack", () => {
  const items = [
    item({ qid: "Q100", label: "A Star Is Born", sitelinks: 40, year: 2018, creators: ["Bradley Cooper"] }),
    item({ qid: "Q101", label: "A Star Is Born", sitelinks: 30, year: 1954, creators: ["George Cukor"] }),
    item({ qid: "Q102", label: "Forrest Gump", sitelinks: 90 }),
    item({ qid: "Q103", label: "The Godfather", sitelinks: 95, year: 1972, creators: ["Francis Ford Coppola"] }),
    item({ qid: "Q104", label: "Titanic", sitelinks: 99, year: 1997, creators: ["James Cameron"] }),
    item({ qid: "Q105", label: "Godfather, The", sitelinks: 10, year: 1972, creators: ["Francis Ford Coppola"] }),
    item({ qid: "Q106", label: "Jurassic Park", sitelinks: 80, year: 1993, creators: ["Steven Spielberg"] }),
  ];
  const existing = [
    { id: "movies-1", answer: "Godfather", aliases: ["The Godfather"], source: null },
    { id: "movies-2", answer: "Some Movie", aliases: [], source: "wikidata:Q106" },
  ];

  it("dedupes against the pack (answers, aliases, sources) and within the batch, most popular first", () => {
    const { puzzles, rejects } = buildMovies(items, existing, { threshold: 20 });
    expect(puzzles.map((p) => [p.source, p.answer])).toEqual([
      ["wikidata:Q102", "Forrest Gump"],
      ["wikidata:Q100", "A Star Is Born"],
    ]);
    expect(rejects.map((r) => [r.source, r.reason, r.detail])).toEqual([
      ["wikidata:Q104", "use at least 2 words", null],
      ["wikidata:Q103", "already in the pack", "movies-1"],
      ["wikidata:Q106", "already imported", null],
      ["wikidata:Q101", "same answer as a more popular title in this batch", "wikidata:Q100"],
    ]);
    expect(puzzles[1]).toMatchObject({ pack: "movies", hint: "2018 film by Bradley Cooper", aliases: [], sitelinks: 40, year: 2018 });
  });

  it("rejects, with publish's reason, a title whose answer would still end in brackets", () => {
    const titles = [
      item({ qid: "Q3930017", label: "Randall & Hopkirk (Deceased) (2000 TV series)", sitelinks: 40, creators: ["Dennis Spooner"] }),
      item({ qid: "Q2655478", label: "Cliché (Hush Hush) (song)", sitelinks: 30, creators: ["Alexandra Stan"] }),
      item({ qid: "Q102", label: "Forrest Gump", sitelinks: 20 }),
    ];
    const { puzzles, rejects } = buildMovies(titles, [], { threshold: 20 });
    expect(puzzles.map((p) => p.answer)).toEqual(["Forrest Gump"]);
    expect(batchProblems(puzzles)).toEqual([]);
    expect(rejects.map((r) => [r.source, r.reason])).toEqual([
      ["wikidata:Q3930017", "ends in brackets (read as a disambiguation)"],
      ["wikidata:Q2655478", "ends in brackets (read as a disambiguation)"],
    ]);
    const asEdited = { ...puzzles[0]!, source: "wikidata:Q3930017", answer: "Randall & Hopkirk (Deceased)" };
    expect(batchProblems([asEdited])).toEqual(['wikidata:Q3930017 "Randall & Hopkirk (Deceased)": ends in brackets (read as a disambiguation)']);
  });

  it("applies the threshold and the limit", () => {
    expect(buildMovies(items, [], { threshold: 85 }).puzzles.map((p) => p.answer)).toEqual(["The Godfather", "Forrest Gump"]);
    expect(buildMovies(items, [], { threshold: 91 }).puzzles.map((p) => p.answer)).toEqual(["The Godfather"]);
  });

  it("skips what isn't out yet", () => {
    const { puzzles, rejects } = buildMovies(items, [], { threshold: 85, thisYear: 1980 });
    expect(puzzles.map((p) => p.answer)).toEqual(["The Godfather"]);
    expect(rejects.find((r) => r.source === "wikidata:Q102")?.reason).toBe("not out yet");
    expect(buildMovies(items, [], { threshold: 1, limit: 2 }).puzzles.map((p) => p.answer)).toEqual(["The Godfather", "Forrest Gump"]);
  });

  it("refreshes the popularity of what D1 has: by source, else (no source) by answer or alias, the most popular item", () => {
    const now = [
      ...existing,
      { id: "movies-3", answer: "A Star Is Born", aliases: [], source: null },
      { id: "movies-4", answer: "Not On Wikidata", aliases: [], source: null },
      { id: "movies-5", answer: "Forrest Gump", aliases: [], source: "wikidata:Q999" },
    ];
    expect(popularityRefresh(movies, items, inMovies(now))).toEqual([
      { pack: "movies", id: "movies-1", sitelinks: 95 },
      { pack: "movies", id: "movies-2", sitelinks: 80 },
      { pack: "movies", id: "movies-3", sitelinks: 40 },
    ]);
  });

  it("refreshes an imported puzzle its source doesn't know by the only title with its answer and year", () => {
    const now = [
      { id: "movies-5", answer: "Forrest Gump", hint: "1994 film by Robert Zemeckis", aliases: [], source: "wikidata:Q999" },
      // Two titles have this answer and year: no guess.
      { id: "movies-6", answer: "Twin Story", hint: "1994 film by Robert Zemeckis", aliases: [], source: "wikidata:Q998" },
      // No year in its hint: no match.
      { id: "movies-7", answer: "Jurassic Park", hint: "film by Steven Spielberg", aliases: [], source: "wikidata:Q997" },
    ];
    const twins = [item({ qid: "Q201", label: "Twin Story", sitelinks: 7 }), item({ qid: "Q202", label: "Twin Story", sitelinks: 6 })];
    expect(popularityRefresh(movies, [...items, ...twins], inMovies(now))).toEqual([{ pack: "movies", id: "movies-5", sitelinks: 90 }]);
  });
});

describe("buildBatch", () => {
  const night = item({ qid: "Q500", label: "Night Train Story", sitelinks: 40, year: 1990, creators: ["Ana Lima"] });
  const other = item({ qid: "Q501", label: "Morning Ferry Song", sitelinks: 30, year: 1991, creators: ["Ana Lima"] });

  it("skips a source another pack has, in D1 or earlier in the batch, so it is counted once", () => {
    const packs = [
      { pack: movies, loaded: loaded([night]) },
      { pack: findPack("worldmovies"), loaded: loaded([night, other]) },
      { pack: findPack("worldtv"), loaded: loaded([other]) },
    ];
    const inD1 = indexPuzzlesInD1(inPack("tv", [{ id: "tv-501", answer: "Morning Ferry", aliases: [], source: "wikidata:Q501" }]));
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs, inD1 }, { threshold: 3 });
    expect(batch.puzzles.map((p) => [p.pack, p.source])).toEqual([["movies", "wikidata:Q500"]]);
    expect(batch.rejects.map((r) => [r.pack, r.source, r.reason, r.detail])).toEqual([
      ["worldmovies", "wikidata:Q500", "in another pack of this batch", "movies"],
      ["worldmovies", "wikidata:Q501", "already imported", null],
      ["worldtv", "wikidata:Q501", "already imported", null],
    ]);
    expect(batch.packs.worldmovies!.available).toEqual({ 3: 0, 20: 0, 25: 0, 30: 0 });
  });
});

describe("a pack from TMDB", () => {
  it("keys a title Wikidata doesn't have by its IMDb id, and one it has by both", () => {
    const titles = [film("tt0100001", "Pyaar Ki Raah", { popularity: 40 }), film("tt0100002", "Dil Ki Baat", { source: "wikidata:Q900002", popularity: 30 })];
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs: [{ pack: bollywood, loaded: loaded(titles) }], inD1: indexPuzzlesInD1([]) }, { threshold: 1 });
    expect(batch.puzzles).toEqual([
      { pack: "bollywood", answer: "Pyaar Ki Raah", hint: "1994 Hindi film by Ravi Mehra", about: null, aliases: [], source: null, imdbId: "tt0100001", sitelinks: 40, year: 1994 },
      { pack: "bollywood", answer: "Dil Ki Baat", hint: "1994 Hindi film by Ravi Mehra", about: null, aliases: [], source: "wikidata:Q900002", imdbId: "tt0100002", sitelinks: 30, year: 1994 },
    ]);
  });

  it("names the lead when no director can be", () => {
    const noDirector = film("tt0100003", "Naya Din Aaya", { creators: [], fallback: ["Asha Rao", "Vijay Kumar"] });
    expect(makeHint(bollywood, noDirector, "Naya Din Aaya")).toEqual({ ok: true, value: "1994 Hindi film starring Asha Rao" });
  });

  it("skips what D1 has by its Wikidata item or IMDb id, in any pack", () => {
    const titles = [film("tt0100001", "Pyaar Ki Raah"), film("tt0100002", "Dil Ki Baat", { source: "wikidata:Q900002" }), film("tt0100004", "Naya Din Aaya")];
    const inD1 = indexPuzzlesInD1([
      ...inPack("worldmovies", [{ id: "worldmovies-900002", answer: "Heart Talk", aliases: [], source: "wikidata:Q900002" }]),
      ...inPack("bollywood", [{ id: "bollywood-1000000100001", answer: "Pyaar Ki Raah", aliases: [], source: null, imdbId: "tt0100001" }]),
    ]);
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs: [{ pack: bollywood, loaded: loaded(titles) }], inD1 }, { threshold: 1 });
    expect(batch.puzzles.map((p) => p.imdbId)).toEqual(["tt0100004"]);
    // Equally popular: the one with a Wikidata item first (title numbers, title.ts).
    expect(batch.rejects.map((r) => [r.source, r.imdbId, r.reason])).toEqual([
      ["wikidata:Q900002", "tt0100002", "already imported"],
      [null, "tt0100001", "already imported"],
    ]);
  });
});
