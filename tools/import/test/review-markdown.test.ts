import { describe, expect, it } from "vitest";
import { buildBatch } from "../src/build";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { findPack } from "../src/packs";
import { reviewMarkdown } from "../src/review-markdown";
import type { Title } from "../src/title";

const film = (qid: string, label: string, popularity: number): Title => ({
  source: `wikidata:${qid}`,
  imdbId: null,
  label,
  popularity,
  description: null,
  year: 1990,
  creators: ["Ana Lima"],
  fallback: [],
  types: [],
});

describe("review.md", () => {
  it("counts each reason once per pack, whichever title or puzzle it names", () => {
    const items = [film("Q1", "Night Train Story", 50), film("Q2", "Night Train Story", 40), film("Q3", "Morning Ferry Song", 30), film("Q4", "Morning Ferry Song", 20)];
    const inD1 = indexPuzzlesInD1([
      { pack: "movies", id: "movies-8", answer: "Quiet Engine", hint: "1990 film by Ana Lima", aliases: [], source: null, imdbId: null },
      { pack: "movies", id: "movies-9", answer: "Loud Engine", hint: "1990 film by Ana Lima", aliases: [], source: null, imdbId: null },
    ]);
    const more = [film("Q5", "Quiet Engine", 15), film("Q6", "Loud Engine", 12)];
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs: [{ pack: findPack("movies"), loaded: { fetchedAt: "", titles: [...items, ...more] } }], inD1 }, { threshold: 3 });
    const markdown = reviewMarkdown(batch);
    expect(markdown).toContain("\nsame answer as a more popular title in this batch: 2 · already in the pack: 2\n");
    expect(markdown).toContain("| Night Train Story | same answer as a more popular title in this batch (wikidata:Q1) | [Q2]");
    expect(markdown).toContain("| Quiet Engine | already in the pack (movies-8) | [Q5]");
  });

  it("names a title Wikidata doesn't have by its IMDb id, and links its IMDb page", () => {
    const tmdb = (imdbId: string, label: string, popularity: number): Title => ({ ...film("Q1", label, popularity), source: null, imdbId, creators: ["Ravi Mehra"] });
    const loaded = { fetchedAt: "", titles: [tmdb("tt0100001", "Pyaar Ki Raah", 40), tmdb("tt0100002", "Pyaar Ki Raah", 30)] };
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs: [{ pack: findPack("bollywood"), loaded }], inD1: indexPuzzlesInD1([]) }, { threshold: 1 });
    const markdown = reviewMarkdown(batch);
    expect(markdown).toContain("+ Pyaar Ki Raah  —  1990 Hindi film by Ravi Mehra  [tt0100001, 40]");
    expect(markdown).toContain("| Pyaar Ki Raah | same answer as a more popular title in this batch (imdb:tt0100001) | [tt0100002](https://www.imdb.com/title/tt0100002/) | 30 |");
  });
});
