// An entity's class (entity_classes): one of our own broad groups ("film", "person"), from the Wikidata classes its
// item is an instance of. Data, not code: tune here and run fetch and build again; the import writes every entity
// class to entity_classes.

/**
 * The most specific first: an entity is of the first entity class it fits. Wikidata files software and websites under
 * written works and cities under corporations, so Spotify is software before a book and Yonkers a city before a
 * company; a band is a band before a company, a country a country before a place.
 */
export const ENTITY_CLASS_WIKIDATA_CLASSES = [
  { entityClass: "person", wikidataClasses: ["Q5"] },
  { entityClass: "character", wikidataClasses: ["Q95074"] },
  { entityClass: "film", wikidataClasses: ["Q11424"] },
  { entityClass: "tv series", wikidataClasses: ["Q5398426"] },
  { entityClass: "song", wikidataClasses: ["Q7366", "Q134556"] },
  { entityClass: "album", wikidataClasses: ["Q482994"] },
  { entityClass: "video game", wikidataClasses: ["Q7889"] },
  { entityClass: "website", wikidataClasses: ["Q35127"] },
  { entityClass: "software", wikidataClasses: ["Q7397"] },
  { entityClass: "book", wikidataClasses: ["Q7725634", "Q571", "Q47461344"] },
  { entityClass: "band", wikidataClasses: ["Q215380"] },
  { entityClass: "team", wikidataClasses: ["Q12973014", "Q847017"] },
  { entityClass: "country", wikidataClasses: ["Q6256", "Q3624078"] },
  { entityClass: "city", wikidataClasses: ["Q515", "Q486972"] },
  { entityClass: "company", wikidataClasses: ["Q4830453", "Q783794"] },
  { entityClass: "brand", wikidataClasses: ["Q431289"] },
  { entityClass: "product", wikidataClasses: ["Q10929058"] },
  { entityClass: "building", wikidataClasses: ["Q41176", "Q811979"] },
  { entityClass: "ship", wikidataClasses: ["Q11446"] },
  { entityClass: "award", wikidataClasses: ["Q618779"] },
  { entityClass: "event", wikidataClasses: ["Q1656682"] },
  { entityClass: "place", wikidataClasses: ["Q56061", "Q82794", "Q271669", "Q15324", "Q473972", "Q839954", "Q6999", "Q2221906"] },
] as const;

export const OTHER_ENTITY_CLASS = "other";

export type EntityClass = (typeof ENTITY_CLASS_WIKIDATA_CLASSES)[number]["entityClass"] | typeof OTHER_ENTITY_CLASS;

/** Every entity class, the rows of entity_classes. */
export const ENTITY_CLASSES: readonly EntityClass[] = [...ENTITY_CLASS_WIKIDATA_CLASSES.map((group) => group.entityClass), OTHER_ENTITY_CLASS];

/**
 * The entity class of an item from those its Wikidata classes fit (each Wikidata class's indexes in
 * ENTITY_CLASS_WIKIDATA_CLASSES, from its subclass closure): the first, or "other" when none fits.
 */
export function entityClassOf(fits: Iterable<readonly number[]>): EntityClass {
  let first: number = ENTITY_CLASS_WIKIDATA_CLASSES.length;
  for (const indexes of fits) for (const index of indexes) first = Math.min(first, index);
  const groups: readonly { entityClass: EntityClass }[] = ENTITY_CLASS_WIKIDATA_CLASSES;
  return groups[first]?.entityClass ?? OTHER_ENTITY_CLASS;
}
