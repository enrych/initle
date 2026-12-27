// What kind of thing a name is, as the reveal shows it ("film", "person"): one of a small fixed set, from the
// Wikidata classes its item is an instance of. Data, not code: tune here and run fetch and build again.
import type { NAME_KINDS } from "@initle/db";

/** A kind a name is shown as: one of the names table's (NAME_KINDS), "other" when it fits none of the table below. */
export type NameKind = (typeof NAME_KINDS)[number];
export const OTHER_KIND: NameKind = "other";

/** The kinds of place, whose titles name them "Town, Region": a city, a country, a building or any other place. */
export const PLACE_KINDS: ReadonlySet<NameKind> = new Set(["city", "country", "building", "place"]);

/** A kind and the Wikidata classes whose instances (of the class or any subclass) are of it. */
export type KindClasses = { kind: NameKind; classes: readonly string[] };

/**
 * The most specific first: a name is of the first kind it fits. Wikidata files software and websites under written
 * works and cities under corporations, so Spotify is software before a book and Yonkers a city before a company; a
 * band is a band before a company, a country a country before a place.
 */
export const KIND_CLASSES: readonly KindClasses[] = [
  { kind: "person", classes: ["Q5"] },
  { kind: "character", classes: ["Q95074"] },
  { kind: "film", classes: ["Q11424"] },
  { kind: "tv series", classes: ["Q5398426"] },
  { kind: "song", classes: ["Q7366", "Q134556"] },
  { kind: "album", classes: ["Q482994"] },
  { kind: "video game", classes: ["Q7889"] },
  { kind: "website", classes: ["Q35127"] },
  { kind: "software", classes: ["Q7397"] },
  { kind: "book", classes: ["Q7725634", "Q571", "Q47461344"] },
  { kind: "band", classes: ["Q215380"] },
  { kind: "team", classes: ["Q12973014", "Q847017"] },
  { kind: "country", classes: ["Q6256", "Q3624078"] },
  { kind: "city", classes: ["Q515", "Q486972"] },
  { kind: "company", classes: ["Q4830453", "Q783794"] },
  { kind: "brand", classes: ["Q431289"] },
  { kind: "product", classes: ["Q10929058"] },
  { kind: "building", classes: ["Q41176", "Q811979"] },
  { kind: "ship", classes: ["Q11446"] },
  { kind: "award", classes: ["Q618779"] },
  { kind: "event", classes: ["Q1656682"] },
  { kind: "place", classes: ["Q56061", "Q82794", "Q271669", "Q15324", "Q473972", "Q839954", "Q6999", "Q2221906"] },
];

/**
 * The kind of an item from the kinds its classes fit (each class's indexes in KIND_CLASSES, from its subclass
 * closure): the first, or "other" when none fits.
 */
export function kindOf(classKinds: Iterable<readonly number[]>): NameKind {
  let first = KIND_CLASSES.length;
  for (const kinds of classKinds) for (const index of kinds) first = Math.min(first, index);
  return KIND_CLASSES[first]?.kind ?? OTHER_KIND;
}
