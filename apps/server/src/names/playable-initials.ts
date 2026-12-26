// Which initials are served: any number of letters, as long as enough well-known names fit them. The owner sets what
// "enough" and "well known" are (playable_settings); the hourly job derives playable_initials from the index.
import { DAY_MS } from "@initle/core";
import { database } from "@initle/db/d1";
import { NAMES_INDEX } from "./index-queries";
import { type PlayableInitials, type PlayableSettings, readPlayableSettings, replacePlayableInitials } from "./playable-initials-repo";

/** The index changes once a year and by the owner's hand, so the playable initials are rebuilt once a day. */
const REBUILD_EVERY_MS = DAY_MS;
const FIRST_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * The hourly job's step: rebuild the playable initials when they are due: never built, a day old, or the owner
 * changed the settings (or set rebuilt_at to NULL after an import). Returns how many are playable, or null when it
 * wasn't due.
 */
export async function rebuildPlayableInitialsIfDue(db: D1Database, now: number): Promise<number | null> {
  const settings = await readPlayableSettings(db);
  if (!isRebuildDue(settings, now)) return null;
  const playable = await countPlayableInitials(db, settings);
  await replacePlayableInitials(db, playable, settings, now);
  console.log("Playable initials rebuilt", { playable: playable.length, well_known_fame: settings.well_known_fame, min_well_known: settings.min_well_known });
  return playable.length;
}

const isRebuildDue = (settings: PlayableSettings, now: number) => settings.rebuilt_at === null || now - settings.rebuilt_at >= REBUILD_EVERY_MS;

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
