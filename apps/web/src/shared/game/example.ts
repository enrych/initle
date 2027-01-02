/** The game in one line, as Home's headline states it. */
export const GAME_RULE = "Name anything with a name that fits the initials";
/** The game's rule with the kinds of names that count, as the guide states it. */
export const GAME_RULE_IN_FULL = `${GAME_RULE}: famous people, films, songs, shows, places, brands…`;

/** The kinds of names that count, as the guide shows them: each its mark and its label. */
export const NAME_KINDS = {
  people: { emoji: "👤", label: "People" },
  films: { emoji: "🎬", label: "Films" },
  songs: { emoji: "🎵", label: "Songs" },
  shows: { emoji: "📺", label: "Shows" },
  places: { emoji: "📍", label: "Places" },
  brands: { emoji: "🏷️", label: "Brands" },
  games: { emoji: "🎮", label: "Games" },
} as const;
export type NameKind = keyof typeof NAME_KINDS;

/**
 * The initials the game is explained with, on Home and in How to play, names that count for them with their kind, and an
 * entry that fits them but doesn't count (an ordinary thing, not a name), with why. Owner's call (#339): with only 5–14 well-known names
 * they may be dealt at Impossible, one set in thousands, and that's accepted.
 */
export const GAME_EXAMPLE = {
  initials: "GOT",
  names: [
    { text: "Game of Thrones", kind: "shows" },
    { text: "Ghost of Tsushima", kind: "games" },
  ],
  notCounted: { text: "Glass of tea", why: "not a name" },
} as const satisfies { initials: string; names: readonly { text: string; kind: NameKind }[]; notCounted: { text: string; why: string } };

/** One entry typed for a set of initials: whether it counts, and the rule that decides it. */
export type WorkedEntry = { text: string; counts: boolean; why: string };
type WorkedExample = { initials: string; entries: WorkedEntry[] };

/**
 * The examples How to play works through, one rule each. Every entry that counts fits its initials (tested). Like
 * GAME_EXAMPLE's, the initials may be dealt at Impossible.
 */
export const WORKED_EXAMPLES: WorkedExample[] = [
  {
    initials: "KFC",
    entries: [
      { text: "Kentucky Fried Chicken", counts: true, why: "one specific brand" },
      { text: "Korean Fried Chicken", counts: false, why: "a kind of dish: you can say “my Korean fried chicken”" },
    ],
  },
  { initials: "TDK", entries: [{ text: "The Dark Knight", counts: true, why: "every word counts, “The” too" }] },
  { initials: "SMNWH", entries: [{ text: "Spider-Man: No Way Home", counts: true, why: "a hyphen fits both ways, so it fits SNWH too" }] },
  { initials: "JKR", entries: [{ text: "J.K. Rowling", counts: true, why: "each dotted letter is a word" }] },
  { initials: "TAJ", entries: [{ text: "Tom & Jerry", counts: true, why: "& counts as “and”" }] },
  {
    initials: "GTAV",
    entries: [
      { text: "Grand Theft Auto V", counts: true, why: "Roman numerals are letters" },
      { text: "Grand Theft Auto 5", counts: false, why: "names with digits are left out" },
    ],
  },
];
