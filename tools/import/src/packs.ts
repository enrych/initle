// What each pack imports from Wikidata: which items, how popular they must be, and how the hint reads.
// Popularity is an item's sitelinks count: how many Wikipedias (and sister sites) have a page on it.

// Wikidata items
const FILM = "Q11424";
const TV_SERIES = "Q5398426"; // television series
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
export const FORM_OF_WORK = "P7937"; // e.g. novel, novella
const COUNTRY_OF_ORIGIN = "P495";
const ORIGINAL_LANGUAGE = "P364"; // of a film or TV show
const LANGUAGE = "P407"; // language of a work, e.g. a song's
const AUTHOR = "P50";
const DIRECTOR = "P57";
const CREATOR = "P170";
const PERFORMER = "P175";
const ORIGINAL_BROADCASTER = "P449"; // e.g. a TV network
const PUBLICATION_DATE = "P577";
const START_TIME = "P580";
const INCEPTION = "P571";

/**
 * Fewest sitelinks fetched: every title from here up is imported (#144), though only those at a pack's bar are played.
 * The cache holds everything from here up, so a threshold can't go below it.
 */
export const FLOOR = 3;

export type Pack = {
  /** The pack's id in D1 (packs.id). */
  id: string;
  /** SPARQL that binds ?item to the pack's items. */
  items: string;
  /** Fewest sitelinks for a puzzle, unless `build --threshold` says otherwise: the pack's bar (packs.min_popularity). */
  threshold: number;
  /** Thresholds `build` reports counts for, so the owner can pick one. */
  thresholds: number[];
  hint: {
    /** What the hint calls the item, from its classes and forms: "film", "novel". */
    noun: (types: readonly string[]) => string;
    /** Date properties, best first: the year is the earliest date of the first one the item has. */
    dates: string[];
    /** The property naming the people in "film by …". */
    by: string;
    /** Named when no one can be: "TV series on AMC". */
    fallback?: { property: string; word: string };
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
const FILM_HINT: Pack["hint"] = { noun: () => "film", dates: [PUBLICATION_DATE], by: DIRECTOR };
const TV_HINT: Pack["hint"] = { noun: () => "TV series", dates: [START_TIME, PUBLICATION_DATE], by: CREATOR, fallback: { property: ORIGINAL_BROADCASTER, word: "on" } };
const except = (rule: string) => `FILTER NOT EXISTS { ${rule} }`;

export const PACKS: Pack[] = [
  {
    id: "movies", // Hollywood
    items: `${IS_FILM} ${HOLLYWOOD}`,
    threshold: 40,
    thresholds: [30, 40, 60],
    hint: FILM_HINT,
  },
  {
    id: "bollywood",
    // Titles are romanised (#82 D19).
    items: `${IS_FILM} ${HINDI_CINEMA}`,
    threshold: 10,
    thresholds: [8, 10, 15],
    hint: { ...FILM_HINT, noun: () => "Hindi film" },
  },
  {
    id: "worldmovies", // World Cinema
    items: `${IS_FILM} ${except(HOLLYWOOD)} ${except(HINDI_CINEMA)}`,
    threshold: 25,
    thresholds: [20, 25, 30],
    hint: FILM_HINT,
  },
  {
    id: "tv",
    items: `${IS_TV_SERIES} ${ENGLISH_TV}`,
    threshold: 30,
    thresholds: [20, 30, 45],
    hint: TV_HINT,
  },
  {
    id: "worldtv", // World TV
    items: `${IS_TV_SERIES} ${except(ENGLISH_TV)}`,
    threshold: 12,
    thresholds: [10, 12, 15],
    hint: TV_HINT,
  },
  {
    id: "songs",
    items: `VALUES ?type { ${wd(SONG, SINGLE)} } ?item wdt:${INSTANCE_OF} ?type; wdt:${LANGUAGE} ${wd(ENGLISH)}.`,
    threshold: 20,
    thresholds: [15, 20, 30],
    hint: { noun: () => "song", dates: [PUBLICATION_DATE], by: PERFORMER },
  },
  {
    id: "books",
    // Novels and novellas with an author, in any original language: classics travel by their English titles.
    // Starting from the form keeps the query fast; all literary works (Q7725634) outrun the service's 60 s limit.
    items: `hint:Query hint:optimizer "None". VALUES ?form { ${wd(NOVEL, NOVELLA)} } ?item wdt:${FORM_OF_WORK} ?form. ?item wdt:${AUTHOR} [].`,
    threshold: 30,
    thresholds: [20, 30, 45],
    hint: {
      noun: (types) => (types.includes(NOVEL) ? "novel" : types.includes(NOVELLA) ? "novella" : "book"),
      dates: [PUBLICATION_DATE, INCEPTION],
      by: AUTHOR,
    },
  },
];

const PACK_ID = /^[a-z]{2,16}$/;

/** A pack id as D1 takes it (the packs.id CHECK, migration 0008). */
export const isPackId = (id: string) => PACK_ID.test(id);

export const isKnownPack = (id: string) => PACKS.some((pack) => pack.id === id);

export function findPack(id: string): Pack {
  const pack = PACKS.find((p) => p.id === id);
  if (!pack) throw new Error(`Unknown pack "${id}". Packs: ${PACKS.map((p) => p.id).join(", ")}.`);
  return pack;
}

/** The packs named on the command line, or all of them for "all". */
export function choosePacks(names: readonly string[]): Pack[] {
  if (!names.length) throw new Error("Name a pack, or all.");
  return names.includes("all") ? PACKS : names.map(findPack);
}
