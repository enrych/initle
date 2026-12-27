// What kind of thing a name is, as the reveal shows it ("film", "person"): one of a small fixed set, from the
// Wikidata classes its item is an instance of. Data, not code: tune here and run fetch and build again.

/** The kinds a name is shown as; a name of none of them is "other". */
export enum NameKind {
  Person = "person",
  Character = "character",
  Film = "film",
  TvSeries = "tv series",
  Song = "song",
  Album = "album",
  Book = "book",
  VideoGame = "video game",
  Band = "band",
  Company = "company",
  Brand = "brand",
  Product = "product",
  Software = "software",
  Website = "website",
  City = "city",
  Country = "country",
  Place = "place",
  Building = "building",
  Event = "event",
  Team = "team",
  Ship = "ship",
  Award = "award",
  Other = "other",
}

/** A kind and the Wikidata classes whose instances (of the class or any subclass) are of it. */
export type KindClasses = { kind: NameKind; classes: readonly string[] };

/**
 * The most specific first: a name is of the first kind it fits. A band is an organisation before it is a company, a
 * country a place before it is any place, a film a creative work before anything else.
 */
export const KIND_CLASSES: readonly KindClasses[] = [
  { kind: NameKind.Person, classes: ["Q5"] },
  { kind: NameKind.Character, classes: ["Q95074"] },
  { kind: NameKind.Film, classes: ["Q11424"] },
  { kind: NameKind.TvSeries, classes: ["Q5398426"] },
  { kind: NameKind.Song, classes: ["Q7366", "Q134556"] },
  { kind: NameKind.Album, classes: ["Q482994"] },
  { kind: NameKind.VideoGame, classes: ["Q7889"] },
  { kind: NameKind.Book, classes: ["Q7725634", "Q571", "Q47461344"] },
  { kind: NameKind.Band, classes: ["Q215380"] },
  { kind: NameKind.Team, classes: ["Q12973014", "Q847017"] },
  { kind: NameKind.Website, classes: ["Q35127"] },
  { kind: NameKind.Software, classes: ["Q7397"] },
  { kind: NameKind.Company, classes: ["Q4830453", "Q783794"] },
  { kind: NameKind.Brand, classes: ["Q431289"] },
  { kind: NameKind.Product, classes: ["Q10929058"] },
  { kind: NameKind.Country, classes: ["Q6256", "Q3624078"] },
  { kind: NameKind.City, classes: ["Q515", "Q486972"] },
  { kind: NameKind.Building, classes: ["Q41176", "Q811979"] },
  { kind: NameKind.Ship, classes: ["Q11446"] },
  { kind: NameKind.Award, classes: ["Q618779"] },
  { kind: NameKind.Event, classes: ["Q1656682"] },
  { kind: NameKind.Place, classes: ["Q56061", "Q82794", "Q271669", "Q15324", "Q473972", "Q839954", "Q6999", "Q2221906"] },
];

/**
 * The kind of an item from the kinds its classes fit (each class's indexes in KIND_CLASSES, from its subclass
 * closure): the first, or "other" when none fits.
 */
export function kindOf(classKinds: Iterable<readonly number[]>): NameKind {
  let first = KIND_CLASSES.length;
  for (const kinds of classKinds) for (const index of kinds) first = Math.min(first, index);
  return KIND_CLASSES[first]?.kind ?? NameKind.Other;
}
