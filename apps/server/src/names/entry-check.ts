// Checking what a player typed for a round's initials: the one way an entry is accepted, corrected or not counted.
// The Daily, rooms and Solo call this; nothing else reads the names index.
import { EntryText, type IndexedName, chunk, initialsReadings, matchKey, soundKey } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { NAMES_INDEX, SPELLINGS_AMONG_MAX } from "./index-queries";
import { canBeMisspelt, nearCertainSpelling, slipsOf } from "./misspelling";

/**
 * What a check made of an entry. `correction` is an offer, not a find: the player sends `name` back as a new entry,
 * and that is accepted like any other.
 */
export type EntryCheck = ({ result: "accepted" } & IndexedName) | ({ result: "correction" } & IndexedName) | { result: "not-counted" };

const NOT_COUNTED: EntryCheck = { result: "not-counted" };

/**
 * More well-known spellings than this that sound like an entry, and none of them is offered for how it sounds. It
 * also bounds what that search reads under initials where hundreds of names share a sound.
 */
export const SOUND_ALIKES_MAX = 100;

/**
 * Check `text` against the names that fit `initials`: accepted when it spells one, the most famous when several are
 * spelt that way; else a correction when it is a near-certain misspelling of exactly one; else not counted, as is
 * text that is no entry (core EntryText).
 */
export async function checkEntry(db: D1Database, initials: string, text: string): Promise<EntryCheck> {
  const entry = EntryText.safeParse(text);
  if (!entry.success || !canBeName(entry.data)) return NOT_COUNTED;
  const typedKey = matchKey(entry.data);
  const orm = database(db);
  const spelt = await findNameSpelt(orm, initials, typedKey);
  if (spelt) return { result: "accepted", ...spelt };
  if (!canBeMisspelt(typedKey)) return NOT_COUNTED;
  const misspelt = await findNameMisspelt(orm, initials, typedKey);
  return misspelt ? { result: "correction", ...misspelt } : NOT_COUNTED;
}

/**
 * Whether core's rules would index `text` at all: they leave out text with no letters, a digit or another script.
 * Such an entry is no name, and no misspelling of one.
 */
const canBeName = (text: string) => initialsReadings(text).length > 0;

/** The name this spelling counts as: the owner's ruling first, then the index. */
async function findNameSpelt(orm: Database, initials: string, key: string): Promise<IndexedName | undefined> {
  const [allowed, indexed] = await orm.batch([NAMES_INDEX.allowedName(orm, initials, key), NAMES_INDEX.mostFamousSpelt(orm, initials, key)]);
  return allowed[0] ?? indexed[0];
}

async function findNameMisspelt(orm: Database, initials: string, typedKey: string): Promise<IndexedName | undefined> {
  const nearSpellings = await findNearSpellings(orm, initials, typedKey);
  const spelling = nearCertainSpelling(typedKey, nearSpellings);
  if (!spelling) return undefined;
  const [name] = await NAMES_INDEX.mostFamousSpelt(orm, initials, spelling);
  // A spelling is stored without its spaces and capitals, so the correction is shown as the name itself, and only
  // when the name is written that way: an alternate name ("Bombay" for Mumbai) has no text of its own to offer.
  return name && matchKey(name.name) === spelling ? name : undefined;
}

/** The spellings under `initials` that `typedKey` may be a misspelling of: those a slip away, and those that sound like it. */
async function findNearSpellings(orm: Database, initials: string, typedKey: string): Promise<string[]> {
  const typedSound = soundKey(typedKey);
  // Never empty: any letter added to a key is a slip of it.
  const [firstSlips, ...moreSlips] = chunk(slipsOf(typedKey), SPELLINGS_AMONG_MAX).map((slips) => NAMES_INDEX.spellingsAmong(orm, initials, slips));
  // No sound ("WWE"): every other soundless spelling would match.
  const soundAlikes = typedSound ? [NAMES_INDEX.spellingsSounding(orm, initials, typedSound, SOUND_ALIKES_MAX)] : [];
  const found = await orm.batch([firstSlips!, ...moreSlips, ...soundAlikes]);
  return found.flat().map((row) => row.match_key);
}
