// Which initials are served: any number of letters, as long as enough well-known names fit them. The owner sets what
// "enough" and "well known" are (name_settings); playable_initials is derived from the index when that changes.
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";
import { type PlayableInitials, type PlayableSettings, readPlayableSettings, replacePlayableInitials } from "./playable-initials-repo";

const FIRST_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The hourly job's step: rebuild the playable initials when a rebuild is asked for (name_settings.playable_rebuilt_at
 * is NULL), and read one row otherwise. The index only changes with an import, so nothing rebuilds on a timer: a new
 * database starts asked, the import asks when it finishes, and a changed setting asks by itself. A rebuild that finds
 * none (an empty or half-imported index) keeps the playable initials and stays asked for. Returns how many are
 * playable, or null when no rebuild was asked for.
 */
export async function rebuildPlayableInitialsIfAsked(db: D1Database, now: number): Promise<number | null> {
  const settings = await readPlayableSettings(db);
  if (settings.playable_rebuilt_at !== null) return null;
  const playable = await countPlayableInitials(db, settings);
  if (playable.length === 0) {
    console.error("No playable initials: the rebuild is left asked for, so the next run tries again", { well_known_fame: settings.well_known_fame, min_well_known: settings.min_well_known });
    return 0;
  }
  await replacePlayableInitials(db, playable, settings, now);
  console.log("Playable initials rebuilt", { playable: playable.length, well_known_fame: settings.well_known_fame, min_well_known: settings.min_well_known });
  return playable.length;
}

/**
 * The playable initials, counted from the index one first letter at a time: one statement over every spelling holds
 * the database for seconds at production size (2.6 s for 9.7 million locally), and nothing else runs meanwhile.
 */
async function countPlayableInitials(db: D1Database, settings: PlayableSettings): Promise<PlayableInitials[]> {
  const orm = database(db);
  const playable: PlayableInitials[] = [];
  for (const letter of FIRST_LETTERS) playable.push(...(await NAMES_INDEX.playableInitials(orm, initialsStartingWith(letter), settings)));
  return playable;
}

/** The range of initials whose first letter is `letter`: up to the next character, which no initials have. */
const initialsStartingWith = (letter: string) => ({ from: letter, before: String.fromCharCode(letter.charCodeAt(0) + 1) });
