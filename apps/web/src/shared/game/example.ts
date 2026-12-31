/** The game in one line, as Home states it. */
export const GAME_RULE = "Name as many real people, films, places and brands as you can for the initials.";

/**
 * The initials the game is explained with, on Home and in How to play, and names that count for them. The initials
 * are never playable (fewer well-known names than the playable_min_well_known setting asks), so no Daily, Solo game
 * or room deals them and the example gives no game away.
 */
export const GAME_EXAMPLE = { initials: "GOT", names: ["Game of Thrones", "Ghost of Tsushima"] } as const;
