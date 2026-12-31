// Checking what a player typed for a round's initials: the one way an entry is accepted, corrected or not counted. The
// Daily, rooms and Solo call this; the matching rules themselves are core's (matchKey, correctionOf).
import { EntryText, type NamedEntity, canBeTypo, correctionOf, initialsReadings, matchKey, maxTypoEdits } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";
import { parseGameSettings, readGameSettings } from "./game-settings";

/** What a player typed for a round's initials. */
export type Entry = { initials: string; text: string };

/** An entity an entry named, with the alias it matched. */
export type NamedAnswer = NamedEntity & { aliasId: number };

/**
 * What a check made of an entry. `corrected` is an offer, not a find: the player sends `name` back as a new entry,
 * and that is accepted like any other.
 */
export type EntryCheck = { result: "accepted"; named: NamedAnswer } | { result: "corrected"; name: string } | { result: "not_counted" };

const NOT_COUNTED: EntryCheck = { result: "not_counted" };

/** The shortest piece of a key the trigram index can look up. */
const TRIGRAM_LENGTH = 3;

/**
 * Check an entry against the live aliases under its initials: accepted when it is spelt like one, as the best-known
 * entity spelt that way; else, when the owner has typo suggestions on, corrected when it is clearly a typo of one entity's label; else not counted. Text that
 * is no entry (core EntryText) is not counted.
 */
export async function checkEntry(db: D1Database, entry: Entry): Promise<EntryCheck> {
  const text = EntryText.safeParse(entry.text);
  if (!text.success || !canBeName(text.data)) return NOT_COUNTED;
  const orm = database(db);
  const typedKey = matchKey(text.data);
  const [named] = await ENTITY_QUERIES.entityNamed(orm, entry.initials, typedKey);
  if (named) return { result: "accepted", named };
  if (!canBeTypo(typedKey) || !(await areTypoSuggestionsEnabled(orm))) return NOT_COUNTED;
  const correction = await findCorrection(orm, entry.initials, typedKey);
  return correction ? { result: "corrected", name: correction } : NOT_COUNTED;
}

/**
 * Whether core's rules would make an alias of `text` at all: they leave out text with no letters, a digit or another
 * script. Such an entry names nothing, and is no typo of a name.
 */
const canBeName = (text: string) => initialsReadings(text).length > 0;

/** Read only for an entry that could be a typo, so an accepted or hopeless entry costs no settings read. */
async function areTypoSuggestionsEnabled(orm: Database): Promise<boolean> {
  return parseGameSettings(await readGameSettings(orm)).typo_suggestions_enabled;
}

/**
 * The label to offer for a typo: the entity it was clearly meant as (core correctionOf), and only when its label is
 * spelt so; an alias ("Bombay" for Mumbai) is never offered.
 */
async function findCorrection(orm: Database, initials: string, typedKey: string): Promise<string | null> {
  const edits = maxTypoEdits(typedKey);
  const lengths = { min: typedKey.length - edits, max: typedKey.length + edits };
  const candidates = await ENTITY_QUERIES.typoCandidates(orm, initials, trigramPieces(typedKey, edits), lengths);
  const meant = correctionOf(typedKey, candidates);
  return meant && matchKey(meant.label) === meant.matchKey ? meant.label : null;
}

/**
 * Pieces of `key` such that any alias `edits` edits away still holds one of them whole: `edits + 1` pieces that don't
 * overlap, as each edit can break only one, and at each boundary the two pieces less the letter beside it, as a swap
 * of the two letters either side of a boundary breaks both pieces there but neither trimmed one. A key too short for pieces of
 * TRIGRAM_LENGTH that survive gets fewer (a 6-letter key swapped in its middle shares no trigram with its alias): a
 * correction missed, never a wrong one.
 */
function trigramPieces(key: string, edits: number): string[] {
  const count = edits + 1;
  const size = Math.max(TRIGRAM_LENGTH, Math.floor(key.length / count));
  const lastStart = key.length - size;
  const starts = Array.from({ length: count }, (_, piece) => (size * count <= key.length ? piece * size : Math.round((piece * lastStart) / edits)));
  const pieces = starts.map((start, piece) => key.slice(start, piece === count - 1 ? key.length : start + size));
  const boundaries = pieces.slice(1).map((_, k) => k + 1);
  const trimmed = boundaries.flatMap((after) => [pieces[after - 1]!.slice(0, -1), pieces[after]!.slice(1)]).filter((piece) => piece.length >= TRIGRAM_LENGTH);
  return [...new Set([...pieces, ...trimmed])];
}
