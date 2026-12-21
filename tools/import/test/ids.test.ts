// Fetching a pack against the stand-in: ids in pages by the item number's last digit, then the details.
import { describe, expect, it } from "vitest";
import { definitionOf, fetchPack } from "../src/fetch";
import { findPack } from "../src/packs";
import { standIn } from "./stand-in";

// Songs (Q7366) and singles (Q134556) in English (P407 Q1860), performer P175, publication date P577. Q7 is both a song
// and a single: one item, however many ways it matches. Q48 has no English name, so it's left out; Q31 is below the floor.
const ITEMS = `
wd:Q30 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 12; rdfs:label "Ocean Song Again"@en.
wd:Q7 wdt:P31 wd:Q7366, wd:Q134556; wdt:P407 wd:Q1860; wikibase:sitelinks 40; rdfs:label "Second Hand Rain"@en.
wd:Q100 wdt:P31 wd:Q134556; wdt:P407 wd:Q1860; wikibase:sitelinks 25; rdfs:label "Late Summer Radio"@en.
wd:Q5 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 30; rdfs:label "Night Bus Home"@en.
wd:Q2001 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 11; rdfs:label "Paper Planes Tonight"@en.
wd:Q48 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 90; rdfs:label "Chanson"@fr.
wd:Q31 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860; wikibase:sitelinks 9; rdfs:label "Too Quiet"@en.
wd:Q30 wdt:P175 wd:Q900; wdt:P577 "2001-05-01T00:00:00Z"^^xsd:dateTime.
wd:Q7 wdt:P175 wd:Q900; wdt:P577 "1999-01-01T00:00:00Z"^^xsd:dateTime, "1998-03-01T00:00:00Z"^^xsd:dateTime.
wd:Q900 rdfs:label "Kim Ray"@en.
`;

describe("fetching a pack", () => {
  const songs = findPack("songs");

  it("gets every item at the floor once, with its details, most popular first", async () => {
    const { query } = standIn(ITEMS);
    const items = await fetchPack(songs, 10, query);
    expect(items.map((i) => [i.qid, i.label, i.sitelinks])).toEqual([
      ["Q7", "Second Hand Rain", 40],
      ["Q5", "Night Bus Home", 30],
      ["Q100", "Late Summer Radio", 25],
      ["Q30", "Ocean Song Again", 12],
      ["Q2001", "Paper Planes Tonight", 11],
    ]);
    expect(items[0]).toMatchObject({ year: 1998, creators: ["Kim Ray"], types: ["Q134556", "Q7366"] });
  });

  it("asks for the ids in ten pages, one per last digit of the item number, each with the pack's query", async () => {
    const { query, sent } = standIn(ITEMS);
    await fetchPack(songs, 10, query);
    const pages = sent.filter((q) => q.includes("STRENDS"));
    expect(pages.map((q) => /STRENDS\(STR\(\?item\), "(\d)"\)/.exec(q)![1])).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    for (const page of pages) expect(page).toContain(songs.items);
    expect(pages.join()).not.toMatch(/ORDER BY|OFFSET|LIMIT/);
  });

  it("fingerprints the pack's queries, so the cache of a changed pack isn't reused", () => {
    expect(definitionOf(songs)).toBe(definitionOf({ ...songs, threshold: 99, hint: { ...songs.hint, noun: () => "tune" } }));
    expect(definitionOf({ ...songs, items: `${songs.items} ?item wdt:P495 wd:Q30.` })).not.toBe(definitionOf(songs));
    expect(definitionOf({ ...songs, hint: { ...songs.hint, by: "P86" } })).not.toBe(definitionOf(songs));
  });
});
