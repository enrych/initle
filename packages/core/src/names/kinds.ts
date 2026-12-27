// What kind of thing a name is, as the reveal shows it ("film", "person"). The ids are the kinds table's rows, which
// migration 0037 seeds with these same ids (a server test holds the two equal): a new kind is one INSERT in a new
// migration and one line here.
export const NAME_KINDS = [
  { id: 1, name: "person" },
  { id: 2, name: "character" },
  { id: 3, name: "film" },
  { id: 4, name: "tv series" },
  { id: 5, name: "song" },
  { id: 6, name: "album" },
  { id: 7, name: "video game" },
  { id: 8, name: "website" },
  { id: 9, name: "software" },
  { id: 10, name: "book" },
  { id: 11, name: "band" },
  { id: 12, name: "team" },
  { id: 13, name: "country" },
  { id: 14, name: "city" },
  { id: 15, name: "company" },
  { id: 16, name: "brand" },
  { id: 17, name: "product" },
  { id: 18, name: "building" },
  { id: 19, name: "ship" },
  { id: 20, name: "award" },
  { id: 21, name: "event" },
  { id: 22, name: "place" },
  { id: 23, name: "other" },
] as const;

export type NameKind = (typeof NAME_KINDS)[number]["name"];

const KIND_IDS: ReadonlyMap<NameKind, number> = new Map(NAME_KINDS.map((kind) => [kind.name, kind.id]));

/** The kinds table's id of a kind. */
export const kindIdOf = (kind: NameKind): number => KIND_IDS.get(kind)!;
