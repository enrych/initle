// The film and TV packs from Wikidata split its films and series between them: each one is in exactly one pack, but
// Hindi cinema, which the bollywood pack takes from TMDB. Run against made-up items with the packs' own queries.
import { describe, expect, it } from "vitest";
import { fetchIds } from "../src/ids";
import { findPack, PACKS } from "../src/packs";
import { FLOOR } from "../src/wikidata-source";
import { standIn } from "./stand-in";

// Film Q11424, TV series Q5398426; country of origin P495, original language P364. USA Q30, UK Q145, Canada Q16,
// India Q668, France Q142, South Korea Q884; English Q1860, Hindi Q1568, French Q150, Spanish Q1321, Tamil Q5885,
// Korean Q9176.
const ITEMS = `
wd:Q101 wdt:P31 wd:Q11424; wdt:P495 wd:Q30; wdt:P364 wd:Q1860.
wd:Q102 wdt:P31 wd:Q11424; wdt:P495 wd:Q30, wd:Q145; wdt:P364 wd:Q1860.
wd:Q103 wdt:P31 wd:Q11424; wdt:P495 wd:Q30, wd:Q668; wdt:P364 wd:Q1860, wd:Q1568.
wd:Q104 wdt:P31 wd:Q11424; wdt:P495 wd:Q668; wdt:P364 wd:Q1568.
wd:Q105 wdt:P31 wd:Q11424; wdt:P495 wd:Q145; wdt:P364 wd:Q1860, wd:Q1568.
wd:Q106 wdt:P31 wd:Q11424; wdt:P495 wd:Q142; wdt:P364 wd:Q150.
wd:Q107 wdt:P31 wd:Q11424; wdt:P495 wd:Q30; wdt:P364 wd:Q1321.
wd:Q108 wdt:P31 wd:Q11424; wdt:P495 wd:Q668; wdt:P364 wd:Q5885.
wd:Q109 wdt:P31 wd:Q11424.
wd:Q110 wdt:P31 wd:Q11424; wdt:P495 wd:Q668, wd:Q30; wdt:P364 wd:Q1568.
wd:Q111 wdt:P31 wd:Q11424; wdt:P495 wd:Q142; wdt:P364 wd:Q150.
wd:Q112 wdt:P31 wd:Q11424; wdt:P495 wd:Q30.
wd:Q113 wdt:P31 wd:Q11424; wdt:P495 wd:Q30, wd:Q142.
wd:Q114 wdt:P31 wd:Q11424; wdt:P495 wd:Q142.
wd:Q201 wdt:P31 wd:Q5398426; wdt:P495 wd:Q145; wdt:P364 wd:Q1860.
wd:Q202 wdt:P31 wd:Q5398426; wdt:P495 wd:Q16; wdt:P364 wd:Q150, wd:Q1860.
wd:Q203 wdt:P31 wd:Q5398426; wdt:P495 wd:Q884; wdt:P364 wd:Q9176.
wd:Q204 wdt:P31 wd:Q5398426; wdt:P495 wd:Q30; wdt:P364 wd:Q1321.
wd:Q205 wdt:P31 wd:Q5398426; wdt:P495 wd:Q668; wdt:P364 wd:Q1860.
wd:Q206 wdt:P31 wd:Q5398426.
wd:Q207 wdt:P31 wd:Q5398426; wdt:P495 wd:Q145.
wd:Q208 wdt:P31 wd:Q5398426; wdt:P495 wd:Q884.
wd:Q301 wdt:P31 wd:Q7366; wdt:P407 wd:Q1860.
wd:Q101 wikibase:sitelinks 50. wd:Q102 wikibase:sitelinks 9. wd:Q103 wikibase:sitelinks 4. wd:Q104 wikibase:sitelinks 30.
wd:Q105 wikibase:sitelinks 80. wd:Q106 wikibase:sitelinks 3. wd:Q107 wikibase:sitelinks 12. wd:Q108 wikibase:sitelinks 7.
wd:Q109 wikibase:sitelinks 5. wd:Q110 wikibase:sitelinks 6. wd:Q111 wikibase:sitelinks 2. wd:Q112 wikibase:sitelinks 20.
wd:Q113 wikibase:sitelinks 4. wd:Q114 wikibase:sitelinks 4. wd:Q207 wikibase:sitelinks 9. wd:Q208 wikibase:sitelinks 9.
wd:Q201 wikibase:sitelinks 40. wd:Q202 wikibase:sitelinks 8. wd:Q203 wikibase:sitelinks 25. wd:Q204 wikibase:sitelinks 6.
wd:Q205 wikibase:sitelinks 11. wd:Q206 wikibase:sitelinks 3. wd:Q301 wikibase:sitelinks 60.
`;

describe("film and TV packs", () => {
  it("put every film and series with FLOOR+ sitelinks in exactly one pack, but Hindi cinema", async () => {
    const { query } = standIn(ITEMS);
    const packOf: Record<string, string[]> = {};
    for (const id of ["movies", "worldmovies", "tv", "worldtv"]) {
      for (const qid of (await fetchIds(findPack(id), FLOOR, query)).keys()) (packOf[qid] ??= []).push(id);
    }
    expect(packOf).toEqual({
      Q101: ["movies"],
      Q102: ["movies"], // US and British
      Q103: ["movies"], // also Hindi and Indian, but English: not Bollywood
      Q105: ["worldmovies"], // English and Hindi, not American: neither Hollywood nor Bollywood
      Q106: ["worldmovies"],
      Q107: ["worldmovies"], // American, not in English
      Q108: ["worldmovies"], // Indian, in Tamil
      Q109: ["worldmovies"], // no country or language known
      // Q104 (Indian, Hindi) and Q110 (Indian and American, Hindi only): Hindi cinema, the bollywood pack's from TMDB
      Q112: ["movies"], // American, no original language known (often a silent film)
      Q113: ["movies"], // American and French, no original language known
      Q114: ["worldmovies"], // French, no original language known
      Q201: ["tv"],
      Q202: ["tv"], // Canadian, French and English
      Q203: ["worldtv"],
      Q204: ["worldtv"], // American, in Spanish
      Q205: ["worldtv"], // English, from a country the tv pack doesn't take
      Q206: ["worldtv"],
      Q207: ["tv"], // British, no original language known
      Q208: ["worldtv"], // Korean, no original language known
    });
  });

  it("take Bollywood from TMDB, by its vote count", () => {
    expect(findPack("bollywood").source).toEqual({ adapter: "tmdb", originalLanguage: "hi", originCountry: "IN" });
  });

  it("have ids D1 takes (the packs.id CHECK, migration 0008)", () => {
    for (const pack of PACKS) expect(pack.id).toMatch(/^[a-z]{2,16}$/);
  });
});
