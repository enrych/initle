/** The game in one line, as Home states it. */
export const GAME_RULE = "Name real things that fit the initials.";

/**
 * The initials the game is explained with, on Home and in How to play, names that count for them, and an entry that
 * fits them but doesn't count (an ordinary thing, not a name). The initials are never playable (fewer well-known names
 * than the lowest difficulty level asks, level_legendary_min_well_known), so no Daily, Solo game or room deals them and
 * the example gives no game away.
 */
export const GAME_EXAMPLE = { initials: "GOT", names: ["Game of Thrones", "Ghost of Tsushima"], notCounted: "Glass of tea" } as const;

/** One entry typed for a set of initials: whether it counts, and the rule that decides it. */
export type WorkedEntry = { text: string; counts: boolean; why: string };
type WorkedExample = { initials: string; entries: WorkedEntry[] };

/**
 * The examples How to play works through, one rule each. Every entry that counts fits its initials (tested). Like
 * GAME_EXAMPLE's, the initials (and those a line names, as SNWH) are never playable, so the examples give no game away.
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
