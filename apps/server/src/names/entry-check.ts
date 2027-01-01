// Checking what a player typed for a round's initials: the one way an entry is accepted, corrected or not counted. The
// Daily, rooms and Solo call this; the matching rules themselves are core's (matchKey, correctionOf).
import { EntryText, type NamedEntity, canBeTypo, correctionOf, initialsReadings, matchKey } from "@initle/core";
import { database } from "@initle/db/d1";
import { ENTITY_QUERIES, type LabelledTypoCandidate } from "./entity-queries";
import { type EntrySettings, loadEntrySettings } from "./game-settings";
import { type BackgroundWork, typoCandidatesWithin } from "./typo-candidates";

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

/**
 * Check an entry against the live aliases under its initials of entities the owner's bar lets count
 * (answer_min_views): accepted when it is spelt like one, as the best-known entity spelt that way; else, when the
 * owner has typo suggestions on, corrected when it is clearly a typo of one such entity's label; else not counted.
 * Text that is no entry (core EntryText) is not counted. A miss waits for the initials' spellings a short while at
 * most (typoCandidatesWithin), and is not counted without them.
 */
export async function checkEntry(db: D1Database, entry: Entry, background: BackgroundWork): Promise<EntryCheck> {
  const text = EntryText.safeParse(entry.text);
  if (!text.success || !canBeName(text.data)) return NOT_COUNTED;
  const orm = database(db);
  const typedKey = matchKey(text.data);
  const settings = await loadEntrySettings(orm);
  const [named] = await ENTITY_QUERIES.entityNamed(orm, entry.initials, typedKey, settings.answer_min_views);
  if (named) return { result: "accepted", named };
  if (!canBeTypo(typedKey) || !settings.typo_suggestions_enabled) return NOT_COUNTED;
  const candidates = await typoCandidatesWithin(orm, entry.initials, background);
  if (candidates === null) return NOT_COUNTED;
  const correction = findCorrection(countingCandidates(candidates, settings), typedKey);
  return correction ? { result: "corrected", name: correction } : NOT_COUNTED;
}

/**
 * Whether core's rules would make an alias of `text` at all: they leave out text with no letters, a digit or another
 * script. Such an entry names nothing, and is no typo of a name.
 */
const canBeName = (text: string) => initialsReadings(text).length > 0;

/** The spellings of entities an entry may count for, as entityNamed's bar: those held are of all well-known entities. */
const countingCandidates = (candidates: readonly LabelledTypoCandidate[], settings: EntrySettings) =>
  candidates.filter((candidate) => candidate.wikipediaViews === null || candidate.wikipediaViews >= settings.answer_min_views);

/**
 * The label to offer for a typo: the entity it was clearly meant as (core correctionOf), and only when its label is
 * spelt so; an alias ("Bombay" for Mumbai) is never offered.
 */
function findCorrection(candidates: readonly LabelledTypoCandidate[], typedKey: string): string | null {
  const meant = correctionOf(typedKey, candidates);
  return meant && matchKey(meant.label) === meant.matchKey ? meant.label : null;
}
