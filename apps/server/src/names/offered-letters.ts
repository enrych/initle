// The letters a pick may range over (#279): from the fewest to the most any playable initials have, within
// PICKABLE_LETTERS. Solo's picker and a room's offer them, and a game is started only on letters they take.
import { type LettersRange, MINUTE_MS, NO_INITIALS_YET, PICKABLE_LETTERS, type RandomSource, cryptoRandom, isLettersWithin, lettersIn } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { ENTITY_QUERIES, initialsByTexts } from "./entity-queries";
import { type PlayableSettings, parseGameSettings, readGameSettings } from "./game-settings";
import { shuffledInitialsOf } from "./initials-draw";

/**
 * How long an isolate keeps the letters offered: finding them costs about a draw of one per length. They change with
 * the names data (an import, a removal), which this delays, and with the settings, which are part of the key.
 */
export const OFFERED_LETTERS_TTL_MS = 10 * MINUTE_MS;
const offeredBySettings = new TtlCache<string, LettersRange | null>({ ttlMs: OFFERED_LETTERS_TTL_MS, maxEntries: 4 });

/** Why a game can't be played on the letters picked: none are playable, or the pick goes past the letters offered. */
export type LettersRefusal = { reason: "none-playable" | "not-offered"; message: string };

/** The letters offered as the settings are now; null while no initials are playable. */
export async function findOfferedLetters(db: D1Database, random: RandomSource = cryptoRandom): Promise<LettersRange | null> {
  const orm = database(db);
  const settings = parseGameSettings(await readGameSettings(orm));
  const key = JSON.stringify([settings.well_known_min_views, settings.playable_min_well_known]);
  return offeredBySettings.getOrLoad(key, () => findLettersWithPlayable(orm, settings, random));
}

/** Why `letters` can't be played now; null when they can. */
export async function refuseLetters(db: D1Database, letters: LettersRange): Promise<LettersRefusal | null> {
  const offered = await findOfferedLetters(db);
  if (!offered) return { reason: "none-playable", message: NO_INITIALS_YET };
  if (!isLettersWithin(letters, offered)) return { reason: "not-offered", message: `Pick from ${offered.min} to ${offered.max} letters.` };
  return null;
}

/** The fewest and most letters of the lengths with a playable initials, each length looked at in one batch. */
async function findLettersWithPlayable(orm: Database, settings: PlayableSettings, random: RandomSource): Promise<LettersRange | null> {
  const lengths = lettersIn(PICKABLE_LETTERS);
  const [first, ...rest] = lengths.map((length) => ENTITY_QUERIES.playable(orm, initialsByTexts(shuffledInitialsOf({ min: length, max: length }, random)), settings, 1));
  const found = await orm.batch([first!, ...rest]);
  const playableLengths = lengths.filter((_, place) => found[place]!.length > 0);
  if (playableLengths.length === 0) return null;
  return { min: playableLengths[0]!, max: playableLengths.at(-1)! };
}
