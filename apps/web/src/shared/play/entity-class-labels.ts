// The words a player reads for an entity class. The class names are the import's (tools/import's entity-classes.ts),
// which may add one before the app has words for it: that one reads as a thing.
import { plural } from "../ui/plural";

type ClassWords = { one: string; many: string };

const ENTITY_CLASS_WORDS = new Map<string, ClassWords>(
  Object.entries({
    person: { one: "person", many: "people" },
    character: { one: "character", many: "characters" },
    film: { one: "film", many: "films" },
    "tv series": { one: "TV series", many: "TV series" },
    song: { one: "song", many: "songs" },
    album: { one: "album", many: "albums" },
    "video game": { one: "video game", many: "video games" },
    website: { one: "website", many: "websites" },
    software: { one: "piece of software", many: "pieces of software" },
    book: { one: "book", many: "books" },
    band: { one: "band", many: "bands" },
    team: { one: "team", many: "teams" },
    country: { one: "country", many: "countries" },
    city: { one: "city", many: "cities" },
    company: { one: "company", many: "companies" },
    brand: { one: "brand", many: "brands" },
    product: { one: "product", many: "products" },
    building: { one: "building", many: "buildings" },
    ship: { one: "ship", many: "ships" },
    award: { one: "award", many: "awards" },
    event: { one: "event", many: "events" },
    place: { one: "place", many: "places" },
    other: { one: "other thing", many: "other things" },
  }),
);

const UNKNOWN_CLASS_WORDS: ClassWords = { one: "thing", many: "things" };

/** How many of an entity class, in words: "4 films", "1 person". */
export function classCountLabel(entityClass: string, count: number): string {
  const words = ENTITY_CLASS_WORDS.get(entityClass) ?? UNKNOWN_CLASS_WORDS;
  return `${count} ${plural(count, words.one, words.many)}`;
}

const EITHER_OF = new Intl.ListFormat("en", { type: "disjunction" });

/** The kinds of names `entityClasses` are, in words, each once: "films, people, or brands". */
export function classKindsLabel(entityClasses: readonly string[]): string {
  const kinds = new Set(entityClasses.map((entityClass) => (ENTITY_CLASS_WORDS.get(entityClass) ?? UNKNOWN_CLASS_WORDS).many));
  return EITHER_OF.format([...kinds]);
}
