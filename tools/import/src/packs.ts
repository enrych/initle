// What each pack imports from Wikidata (#104): which items, how popular they must be, and how their hint reads.
// Popularity is the item's sitelinks count: how many Wikipedias (and sister sites) have a page on it.

export type PackSpec = {
  /** The pack in D1 (packs.id). */
  id: string;
  /** SPARQL pattern that binds ?item to the pack's items. */
  where: string;
  /** Lowest sitelinks fetched (the cache holds everything from here up); thresholds can only be at or above it. */
  floor: number;
  /** Default threshold for `build`: an item needs at least this many sitelinks. */
  threshold: number;
  /** Thresholds whose counts `build` reports, so the owner can pick one. */
  thresholds: number[];
  /** Date properties, best first: the item's year is the earliest year of the first one it has. */
  dateProps: string[];
  /** Property for the people named in the hint ("by …"). */
  creatorProp: string;
  /** Optional property named when there's no creator ("on …", e.g. a TV network). */
  fallbackProp?: string;
  /** What the hint calls the item, from its classes and forms (P31, P7937). */
  noun: (types: readonly string[]) => string;
  /** How the fallback reads: "2008 TV series on AMC". */
  fallbackWord?: string;
};

const ENGLISH = "wd:Q1860";

export const PACKS: Record<string, PackSpec> = {
  // Hollywood: films (Q11424) from the US (Q30) in English.
  movies: {
    id: "movies",
    where: `?item wdt:P31 wd:Q11424; wdt:P495 wd:Q30; wdt:P364 ${ENGLISH}.`,
    floor: 20,
    threshold: 40,
    thresholds: [30, 40, 60],
    dateProps: ["P577"],
    creatorProp: "P57",
    noun: () => "film",
  },
  // Bollywood: Indian (Q668) films whose original language is Hindi (Q1568) and not also English (which brings in
  // foreign films shot partly in Hindi: "Slumdog Millionaire", "Bend It Like Beckham"). Titles are romanised (D19).
  bollywood: {
    id: "bollywood",
    where: `?item wdt:P31 wd:Q11424; wdt:P364 wd:Q1568; wdt:P495 wd:Q668. FILTER NOT EXISTS { ?item wdt:P364 ${ENGLISH} }`,
    floor: 8,
    threshold: 10,
    thresholds: [8, 10, 15],
    dateProps: ["P577"],
    creatorProp: "P57",
    noun: () => "Hindi film",
  },
  // English-language TV series (Q5398426) from the US, UK, Canada, Australia, New Zealand or Ireland: English alone also
  // brings in dubbed or partly English shows from elsewhere ("The Heirs").
  tv: {
    id: "tv",
    where: `VALUES ?country { wd:Q30 wd:Q145 wd:Q16 wd:Q408 wd:Q664 wd:Q27 } ?item wdt:P31 wd:Q5398426; wdt:P364 ${ENGLISH}; wdt:P495 ?country.`,
    floor: 15,
    threshold: 30,
    thresholds: [20, 30, 45],
    dateProps: ["P580", "P577"],
    creatorProp: "P170",
    fallbackProp: "P449",
    fallbackWord: "on",
    noun: () => "TV series",
  },
  // English-language songs (Q7366) and singles (Q134556).
  songs: {
    id: "songs",
    where: `VALUES ?type { wd:Q7366 wd:Q134556 } ?item wdt:P31 ?type; wdt:P407 ${ENGLISH}.`,
    floor: 10,
    threshold: 20,
    thresholds: [15, 20, 30],
    dateProps: ["P577"],
    creatorProp: "P175",
    noun: () => "song",
  },
  // Novels and novellas (form of creative work, P7937) with an author, any original language: classics travel by their
  // English titles. Starting from the form keeps the query fast; all literary works (Q7725634) outrun the 60 s limit.
  books: {
    id: "books",
    where: 'hint:Query hint:optimizer "None". VALUES ?form { wd:Q8261 wd:Q149537 } ?item wdt:P7937 ?form. ?item wdt:P50 [].',
    floor: 15,
    threshold: 30,
    thresholds: [20, 30, 45],
    dateProps: ["P577", "P571"],
    creatorProp: "P50",
    noun: (types) => (types.includes("Q8261") ? "novel" : types.includes("Q149537") ? "novella" : "book"),
  },
};

export function packSpec(id: string): PackSpec {
  const spec = PACKS[id];
  if (!spec) throw new Error(`Unknown pack "${id}". Packs: ${Object.keys(PACKS).join(", ")}`);
  return spec;
}

/** `all` or a list of pack ids → their specs. */
export function packList(args: readonly string[]): PackSpec[] {
  if (!args.length) throw new Error("Name a pack (or all).");
  return args.includes("all") ? Object.values(PACKS) : args.map(packSpec);
}
