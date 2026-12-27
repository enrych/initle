// Spellings never written for a name: insults about living people and vandalism that Wikidata's crowd-edited aliases
// carry, found by the pejorative scan of each build's review. Data, not code: add a line and build again.

/** A spelling to leave out, by the name's Wikidata item and the text as Wikidata has it. */
export type DeniedSpelling = { wikidataId: number; spelling: string };

export const DENIED_SPELLINGS: readonly DeniedSpelling[] = [
  { wikidataId: 76, spelling: "Barry Soetoro" },
  { wikidataId: 36812, spelling: "Bulliam" },
  { wikidataId: 11975, spelling: "Britney Bitch" },
  { wikidataId: 185140, spelling: "Joaquin Bottom" },
  { wikidataId: 122020, spelling: "kendras" },
  { wikidataId: 192682, spelling: "Golfian" },
  { wikidataId: 52392, spelling: "DJ PATATA" },
  { wikidataId: 2239218, spelling: "Franz Hermann" },
];
