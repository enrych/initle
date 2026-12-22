// What each pack imports: from which source (adapters.ts), which titles, how popular they must be, and how the hint
// reads. Popularity is the source's measure: a Wikidata item's sitelinks (how many Wikipedias and sister sites have a
// page on it), a TMDB film's vote count.

// Wikidata items
const FILM = "Q11424";
const TV_SERIES = "Q5398426";
const SONG = "Q7366";
const SINGLE = "Q134556";
const NOVEL = "Q8261";
const NOVELLA = "Q149537";
const ENGLISH = "Q1860";
const HINDI = "Q1568";
const USA = "Q30";
const UK = "Q145";
const CANADA = "Q16";
const AUSTRALIA = "Q408";
const NEW_ZEALAND = "Q664";
const IRELAND = "Q27";
const INDIA = "Q668";

// Wikidata properties
export const INSTANCE_OF = "P31";
export const FORM_OF_WORK = "P7937";
const COUNTRY_OF_ORIGIN = "P495";
// Wikidata gives a film or TV show its original language, and a song its language.
const ORIGINAL_LANGUAGE = "P364";
const LANGUAGE = "P407";
const AUTHOR = "P50";
const DIRECTOR = "P57";
const CREATOR = "P170";
const PERFORMER = "P175";
const ORIGINAL_BROADCASTER = "P449";
const PUBLICATION_DATE = "P577";
const START_TIME = "P580";
const INCEPTION = "P571";

/** A pack's items on Wikidata. */
export type WikidataSource = {
  adapter: "wikidata";
  /** SPARQL that binds ?item to the pack's items. */
  items: string;
  /** Date properties, best first: the year is the earliest date of the first one the item has. */
  dates: string[];
  /** The property naming the people in "film by …". */
  by: string;
  /** The property named when no one can be: the network in "TV series on AMC". */
  fallback?: string;
};

/** A pack's films on TMDB: by original language and country of origin. */
export type TmdbSource = { adapter: "tmdb"; originalLanguage: string; originCountry: string };

export type Pack = {
  /** The pack's id in D1 (packs.id). */
  id: string;
  source: WikidataSource | TmdbSource;
  /** Fewest popularity for a puzzle, unless `build --threshold` says otherwise: the pack's bar (packs.min_popularity). */
  threshold: number;
  /** Thresholds `build` reports counts for, so the owner can pick one. */
  thresholds: number[];
  hint: {
    /** What the hint calls the title, from its classes and forms: "film", "novel". */
    noun: (types: readonly string[]) => string;
    /** The word before a fallback name, when no creator can be named: "on" in "TV series on AMC". */
    fallbackWord?: string;
  };
};

const wd = (...ids: string[]) => ids.map((id) => `wd:${id}`).join(" ");

// Which films and series the packs for one kind of title split between them. Each world pack takes what its kind's other
// packs leave, so every film and series is in exactly one pack.
// A title with no original language on Wikidata (many silent films, some streaming series) goes by its country alone.
const IN_ENGLISH_OR_UNKNOWN = `FILTER(EXISTS { ?item wdt:${ORIGINAL_LANGUAGE} ${wd(ENGLISH)} } || NOT EXISTS { ?item wdt:${ORIGINAL_LANGUAGE} [] })`;
const HOLLYWOOD = `?item wdt:${COUNTRY_OF_ORIGIN} ${wd(USA)}. ${IN_ENGLISH_OR_UNKNOWN}`;
// Not also English: that brings in foreign films shot partly in Hindi ("Slumdog Millionaire").
const HINDI_CINEMA = `?item wdt:${ORIGINAL_LANGUAGE} ${wd(HINDI)}; wdt:${COUNTRY_OF_ORIGIN} ${wd(INDIA)}. FILTER NOT EXISTS { ?item wdt:${ORIGINAL_LANGUAGE} ${wd(ENGLISH)} }`;
// Only from English-speaking countries: English alone also brings in dubbed or partly English shows ("The Heirs").
const ENGLISH_TV = `VALUES ?country { ${wd(USA, UK, CANADA, AUSTRALIA, NEW_ZEALAND, IRELAND)} } ?item wdt:${COUNTRY_OF_ORIGIN} ?country. ${IN_ENGLISH_OR_UNKNOWN}`;
const IS_FILM = `?item wdt:${INSTANCE_OF} ${wd(FILM)}.`;
const IS_TV_SERIES = `?item wdt:${INSTANCE_OF} ${wd(TV_SERIES)}.`;
const films = (items: string): WikidataSource => ({ adapter: "wikidata", items: `${IS_FILM} ${items}`, dates: [PUBLICATION_DATE], by: DIRECTOR });
const tvSeries = (items: string): WikidataSource => ({ adapter: "wikidata", items: `${IS_TV_SERIES} ${items}`, dates: [START_TIME, PUBLICATION_DATE], by: CREATOR, fallback: ORIGINAL_BROADCASTER });
const FILM_HINT: Pack["hint"] = { noun: () => "film" };
const TV_HINT: Pack["hint"] = { noun: () => "TV series", fallbackWord: "on" };
const except = (rule: string) => `FILTER NOT EXISTS { ${rule} }`;

export const PACKS: Pack[] = [
  {
    id: "movies",
    source: films(HOLLYWOOD),
    threshold: 40,
    thresholds: [30, 40, 60],
    hint: FILM_HINT,
  },
  {
    // Wikidata misses much of Hindi cinema; TMDB has it all. Its vote count is the popularity.
    id: "bollywood",
    source: { adapter: "tmdb", originalLanguage: "hi", originCountry: "IN" },
    threshold: 20,
    thresholds: [5, 10, 20, 50, 100],
    hint: { noun: () => "Hindi film", fallbackWord: "starring" },
  },
  {
    id: "worldmovies",
    // Hindi cinema is the bollywood pack's, from TMDB.
    source: films(`${except(HOLLYWOOD)} ${except(HINDI_CINEMA)}`),
    threshold: 25,
    thresholds: [20, 25, 30],
    hint: FILM_HINT,
  },
  {
    id: "tv",
    source: tvSeries(ENGLISH_TV),
    threshold: 30,
    thresholds: [20, 30, 45],
    hint: TV_HINT,
  },
  {
    id: "worldtv",
    source: tvSeries(except(ENGLISH_TV)),
    threshold: 12,
    thresholds: [10, 12, 15],
    hint: TV_HINT,
  },
  {
    id: "songs",
    source: {
      adapter: "wikidata",
      items: `VALUES ?type { ${wd(SONG, SINGLE)} } ?item wdt:${INSTANCE_OF} ?type; wdt:${LANGUAGE} ${wd(ENGLISH)}.`,
      dates: [PUBLICATION_DATE],
      by: PERFORMER,
    },
    threshold: 20,
    thresholds: [15, 20, 30],
    hint: { noun: () => "song" },
  },
  {
    id: "books",
    // Novels and novellas with an author, in any original language: classics travel by their English titles.
    // Starting from the form keeps the query fast; all literary works (Q7725634) outrun the service's 60 s limit.
    source: {
      adapter: "wikidata",
      items: `hint:Query hint:optimizer "None". VALUES ?form { ${wd(NOVEL, NOVELLA)} } ?item wdt:${FORM_OF_WORK} ?form. ?item wdt:${AUTHOR} [].`,
      dates: [PUBLICATION_DATE, INCEPTION],
      by: AUTHOR,
    },
    threshold: 30,
    thresholds: [20, 30, 45],
    hint: { noun: (types) => (types.includes(NOVEL) ? "novel" : types.includes(NOVELLA) ? "novella" : "book") },
  },
];

export const isKnownPack = (id: string) => PACKS.some((pack) => pack.id === id);

export function findPack(id: string): Pack {
  const pack = PACKS.find((p) => p.id === id);
  if (!pack) throw new Error(`Unknown pack "${id}". Packs: ${PACKS.map((p) => p.id).join(", ")}.`);
  return pack;
}

/** The pack's Wikidata source; throws for a pack from another source. */
export function wikidataSourceOf(pack: Pack): WikidataSource {
  if (pack.source.adapter !== "wikidata") throw new Error(`Pack ${pack.id} isn't from Wikidata.`);
  return pack.source;
}

/** The pack's TMDB source; throws for a pack from another source. */
export function tmdbSourceOf(pack: Pack): TmdbSource {
  if (pack.source.adapter !== "tmdb") throw new Error(`Pack ${pack.id} isn't from TMDB.`);
  return pack.source;
}
