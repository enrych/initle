// Spellings never written for a name: insults, vandalism and things that aren't the name at all (a tour, an album)
// that Wikidata's crowd-edited aliases carry, found by reading the best-known names' aliases after each build. Data,
// not code: add a line and build again.

/** A spelling of one name, by the name's Wikidata item and the text as Wikidata or Wikipedia has it. */
export type SpellingOfName = { wikidataId: number; spelling: string };

export const DENIED_SPELLINGS: readonly SpellingOfName[] = [
  { wikidataId: 76, spelling: "Barry Soetoro" },
  { wikidataId: 36812, spelling: "Bulliam" },
  { wikidataId: 11975, spelling: "Britney Bitch" },
  { wikidataId: 185140, spelling: "Joaquin Bottom" },
  { wikidataId: 122020, spelling: "kendras" },
  { wikidataId: 192682, spelling: "Golfian" },
  { wikidataId: 52392, spelling: "DJ PATATA" },
  { wikidataId: 2239218, spelling: "Franz Hermann" },
  { wikidataId: 28034971, spelling: "Mr. Cardamom" },
  { wikidataId: 28034971, spelling: "Young Cardamom" },
  { wikidataId: 15935, spelling: "Yedolf" },
  { wikidataId: 6279, spelling: "Jill Biden's husband" },
  { wikidataId: 1001, spelling: "Gandhi poppadom" },
  { wikidataId: 14752155, spelling: "Internet daddy" },
  { wikidataId: 122020, spelling: "Barely Legal" },
  { wikidataId: 122020, spelling: "Something you've never seen" },
  { wikidataId: 36301, spelling: "The hathaway effect" },
  { wikidataId: 2831, spelling: "The skinniest Jackson" },
  { wikidataId: 130279750, spelling: "mascota" },
  { wikidataId: 309643, spelling: "Leatherface" },
  { wikidataId: 2599, spelling: "Back in the world tour" },
  { wikidataId: 2599, spelling: "Ballets to the music of Paul McCartney" },
  { wikidataId: 144622, spelling: "Both Sides Of The World Tour" },
  { wikidataId: 144622, spelling: "The Hello I Must Be Going Tour" },
  { wikidataId: 34424, spelling: "Pure Intuition: The Best Of Collection" },
  { wikidataId: 180453, spelling: "DollyFest" },
  { wikidataId: 36844, spelling: "Westbury Road" },
  { wikidataId: 395274, spelling: "Marty McFly and The Starlighters" },
  { wikidataId: 36107, spelling: "Float like a butterfly & sting like a bee" },
];
