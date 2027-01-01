// The words and the emoji a player reads for an entity class. The class names are the import's (tools/import's
// entity-classes.ts), which may add one before the app has labels for it: that one reads as a thing.
import { plural } from "@initle/core/client";

/** `emoji`: the class in a shared result, one per name, so a share says what was found without naming it. */
type ClassLabels = { one: string; many: string; emoji: string };

const ENTITY_CLASS_LABELS = new Map<string, ClassLabels>(
  Object.entries({
    person: { one: "person", many: "people", emoji: "👤" },
    character: { one: "character", many: "characters", emoji: "🦸" },
    film: { one: "film", many: "films", emoji: "🎬" },
    "tv series": { one: "TV series", many: "TV series", emoji: "📺" },
    song: { one: "song", many: "songs", emoji: "🎵" },
    album: { one: "album", many: "albums", emoji: "💿" },
    "video game": { one: "video game", many: "video games", emoji: "🎮" },
    website: { one: "website", many: "websites", emoji: "🌐" },
    software: { one: "piece of software", many: "pieces of software", emoji: "💻" },
    book: { one: "book", many: "books", emoji: "📚" },
    band: { one: "band", many: "bands", emoji: "🎸" },
    team: { one: "team", many: "teams", emoji: "🏆" },
    country: { one: "country", many: "countries", emoji: "🗺️" },
    city: { one: "city", many: "cities", emoji: "🏙️" },
    company: { one: "company", many: "companies", emoji: "🏢" },
    brand: { one: "brand", many: "brands", emoji: "🏷️" },
    product: { one: "product", many: "products", emoji: "📦" },
    building: { one: "building", many: "buildings", emoji: "🏛️" },
    ship: { one: "ship", many: "ships", emoji: "🚢" },
    award: { one: "award", many: "awards", emoji: "🏅" },
    event: { one: "event", many: "events", emoji: "📅" },
    place: { one: "place", many: "places", emoji: "📍" },
    other: { one: "other thing", many: "other things", emoji: "✨" },
  }),
);

const UNKNOWN_CLASS_LABELS: ClassLabels = { one: "thing", many: "things", emoji: "✨" };

const labelsOf = (entityClass: string) => ENTITY_CLASS_LABELS.get(entityClass) ?? UNKNOWN_CLASS_LABELS;

/** How many of an entity class, in words: "4 films", "1 person". */
export function classCountLabel(entityClass: string, count: number): string {
  const labels = labelsOf(entityClass);
  return `${count} ${plural(count, labels.one, labels.many)}`;
}

const EITHER_OF = new Intl.ListFormat("en", { type: "disjunction" });

/** The kinds of names `entityClasses` are, in words, each once: "films, people, or brands". */
export function classKindsLabel(entityClasses: readonly string[]): string {
  const kinds = new Set(entityClasses.map((entityClass) => labelsOf(entityClass).many));
  return EITHER_OF.format([...kinds]);
}

/** The entity class as one emoji: "🎬" for a film. */
export const classEmoji = (entityClass: string): string => labelsOf(entityClass).emoji;
