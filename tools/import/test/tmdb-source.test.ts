// The tmdb source adapter, on answers recorded from TMDB (fixtures/tmdb, trimmed to the fields it reads): which films
// discover lists, and how a film becomes a title.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findPack, tmdbSourceOf } from "../src/packs";
import type { TmdbGet } from "../src/tmdb";
import { discoverFilms, titleOf, type TmdbFilm } from "../src/tmdb-source";

const films = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "tmdb", "films.json"), "utf8")) as TmdbFilm[];
const recorded = (title: string) => films.find((film) => film.title === title)!;
const bollywood = tmdbSourceOf(findPack("bollywood"));

describe("a TMDB film as a title", () => {
  it("keys it by its Wikidata item and IMDb id, with its votes, year, directors and leads in billing order", () => {
    expect(titleOf(recorded("Kuch Kuch Hota Hai"))).toEqual({
      source: "wikidata:Q623336",
      imdbId: "tt0172684",
      label: "Kuch Kuch Hota Hai",
      popularity: 468,
      description: null,
      year: 1998,
      creators: ["Karan Johar"],
      fallback: ["Shah Rukh Khan", "Kajol", "Rani Mukerji"],
      types: [],
    });
  });

  it("takes the romanised original over a translated English title, and the English one over Devanagari", () => {
    expect(titleOf(recorded("The Light of Asia"))?.label).toBe("Prem Sanyas");
    expect(titleOf(recorded("Professor"))?.label).toBe("Professor");
  });

  it("takes a romanised alternative title over a translated English one when the original is in Devanagari", () => {
    const film = recorded("Like Stars on Earth");
    expect(titleOf(film)?.label).toBe("Taare Zameen Par");
    const onlyInTheUs = { titles: film.alternative_titles!.titles.filter((alt) => alt.iso_3166_1 !== "IN") };
    expect(titleOf({ ...film, alternative_titles: onlyInTheUs })?.label).toBe("Taare Zameen Par");
    const noneRomanised = { titles: film.alternative_titles!.titles.filter((alt) => alt.type) };
    expect(titleOf({ ...film, alternative_titles: noneRomanised })?.label).toBe("Like Stars on Earth");
  });

  it("takes the romanised title that sounds like the original: a transliteration, never a translation", () => {
    const labelOf = (title: string, original: string, alternatives: [string, string][]) =>
      titleOf({
        ...recorded("Like Stars on Earth"),
        title,
        original_title: original,
        alternative_titles: { titles: alternatives.map(([country, alt]) => ({ iso_3166_1: country, title: alt, type: "" })) },
      })?.label;
    expect(labelOf("Lost Ladies", "लापता लेडीज़", [["GB", "Laapataa Ladies"], ["US", "Laapaata Ladies"]])).toBe("Laapataa Ladies");
    expect(labelOf("Toilet: A Love Story", "टॉयलेट: एक प्रेम कथा", [["GB", "Toilet - Ek Prem Katha"]])).toBe("Toilet - Ek Prem Katha");
    expect(labelOf("Bajrangi Bhaijaan", "बजरंगी भाईजान", [["US", "Brother Bajrangi"]])).toBe("Bajrangi Bhaijaan");
    expect(labelOf("Kal Ho Naa Ho", "कल हो ना हो", [["US", "Tomorrow May Never Come"]])).toBe("Kal Ho Naa Ho");
    expect(labelOf("Ae Dil Hai Mushkil", "ऐ दिल है मुश्किल", [["US", "A Hard Heart"]])).toBe("Ae Dil Hai Mushkil");
    expect(labelOf("Stree 2", "स्त्री 2: सरकटे का आतंक", [["IN", "Strī 2: Sarakaṭē kā ātaṅka"], ["US", "Stree 2: Sarkate Ka Aatank"]])).toBe("Stree 2: Sarkate Ka Aatank");
  });

  it("keys it by whichever id it has, and leaves out a film with neither", () => {
    const film = recorded("Kuch Kuch Hota Hai");
    expect(titleOf({ ...film, external_ids: { wikidata_id: null } })).toMatchObject({ source: null, imdbId: "tt0172684" });
    expect(titleOf({ ...film, imdb_id: "" })).toMatchObject({ source: "wikidata:Q623336", imdbId: null });
    expect(titleOf({ ...film, imdb_id: null, external_ids: { wikidata_id: null } })).toBeNull();
  });

  it("has no year when TMDB has no release date", () => {
    expect(titleOf({ ...recorded("Kuch Kuch Hota Hai"), release_date: "" })?.year).toBeNull();
  });
});

describe("discover", () => {
  /** A discover stand-in: `pages` per release-date range (default 1), each page listing one film. */
  function standIn(pages: (from: string, to: string) => number) {
    const sent: Record<string, string>[] = [];
    const get: TmdbGet = async (path, params = {}) => {
      expect(path).toBe("/discover/movie");
      sent.push(params);
      const [from, to] = [params["primary_release_date.gte"]!, params["primary_release_date.lte"]!];
      return { total_pages: pages(from, to), results: [{ id: Number(`${from.replaceAll("-", "")}${params.page!.padStart(3, "0")}`) }] };
    };
    return { get, sent };
  }

  it("lists each release year's films by original language and country, page by page", async () => {
    const { get, sent } = standIn((from) => (from === "1998-01-01" ? 3 : 1));
    const ids = await discoverFilms("bollywood", bollywood, get, 1999);
    expect(sent[0]).toMatchObject({ with_original_language: "hi", with_origin_country: "IN", include_adult: "false", "primary_release_date.gte": "1900-01-01", "primary_release_date.lte": "1900-12-31", page: "1" });
    expect(ids).toHaveLength(100 + 2);
    expect(ids).toContain(19980101003);
  });

  it("splits a year past discover's 500 pages into months", async () => {
    const { get, sent } = standIn((from, to) => (from === "2010-01-01" && to === "2010-12-31" ? 501 : 1));
    await discoverFilms("bollywood", bollywood, get, 2010);
    const wholeYear = (p: Record<string, string>) => p["primary_release_date.gte"] === "2010-01-01" && p["primary_release_date.lte"] === "2010-12-31";
    const months = sent.filter((p) => p["primary_release_date.gte"]!.startsWith("2010-") && !wholeYear(p));
    expect(months.map((p) => `${p["primary_release_date.gte"]}..${p["primary_release_date.lte"]}`)).toEqual([
      "2010-01-01..2010-01-31", "2010-02-01..2010-02-28", "2010-03-01..2010-03-31", "2010-04-01..2010-04-30", "2010-05-01..2010-05-31", "2010-06-01..2010-06-30",
      "2010-07-01..2010-07-31", "2010-08-01..2010-08-31", "2010-09-01..2010-09-30", "2010-10-01..2010-10-31", "2010-11-01..2010-11-30", "2010-12-01..2010-12-31",
    ]);
  });
});
