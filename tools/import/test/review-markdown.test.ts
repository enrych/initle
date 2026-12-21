import { describe, expect, it } from "vitest";
import { buildBatch } from "../src/build";
import type { RawItem } from "../src/fetch";
import { indexPuzzlesInD1 } from "../src/in-d1";
import { findPack } from "../src/packs";
import { reviewMarkdown } from "../src/review-markdown";

const film = (qid: string, label: string, sitelinks: number): RawItem => ({ qid, label, sitelinks, description: null, year: 1990, creators: ["Ana Lima"], fallback: [], types: [] });

describe("review.md", () => {
  it("counts each reason once per pack, whichever title or puzzle it names", () => {
    const items = [film("Q1", "Night Train Story", 50), film("Q2", "Night Train Story", 40), film("Q3", "Morning Ferry Song", 30), film("Q4", "Morning Ferry Song", 20)];
    const inD1 = indexPuzzlesInD1([
      { pack: "movies", id: "movies-8", answer: "Quiet Engine", aliases: [], source: null },
      { pack: "movies", id: "movies-9", answer: "Loud Engine", aliases: [], source: null },
    ]);
    const more = [film("Q5", "Quiet Engine", 15), film("Q6", "Loud Engine", 12)];
    const batch = buildBatch("b", new Date("2026-12-22T00:00:00.000Z"), { packs: [{ pack: findPack("movies"), cached: { pack: "movies", definition: "", floor: 3, fetchedAt: "", items: [...items, ...more] } }], inD1 }, { threshold: 3 });
    const markdown = reviewMarkdown(batch);
    expect(markdown).toContain("\nsame answer as a more popular title in this batch: 2 · already in the pack: 2\n");
    expect(markdown).toContain("| Night Train Story | same answer as a more popular title in this batch (wikidata:Q1) | [Q2]");
    expect(markdown).toContain("| Quiet Engine | already in the pack (movies-8) | [Q5]");
  });
});
