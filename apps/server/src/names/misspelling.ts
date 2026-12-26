// Which spelling a mistyped entry most likely meant. A correction is offered only when it is near-certain, so a
// player can't fish for names with half an answer or a guess at how one sounds.
import { soundKey } from "@initle/core";

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
/** Shorter entries and names are never corrected: one letter off a four-letter name is another name as often as a slip. */
const CORRECTED_MIN_LENGTH = 5;
/**
 * Longer entries are never corrected: the slips to look up grow with every letter, and a name that long is typed by
 * the few who know it well.
 */
const CORRECTED_MAX_LENGTH = 40;
/** A slip is one letter dropped, added or replaced, or two neighbours swapped. */
const SLIP_DISTANCE = 1;
/** A sound-alike may differ in up to a third of its letters: its vowels and doubled letters, not its consonants. */
const SOUND_ALIKE_LETTERS_PER_EDIT = 3;

/** Whether an entry of this key can be a misspelling at all: outside these lengths nothing is looked up for it. */
export const canBeMisspelt = (key: string) => key.length >= CORRECTED_MIN_LENGTH && key.length <= CORRECTED_MAX_LENGTH;

/** Every text one slip away from `key`: where its misspelt spellings are looked up. */
export function slipsOf(key: string): string[] {
  const slips = new Set<string>();
  for (let at = 0; at <= key.length; at++) {
    const before = key.slice(0, at);
    const from = key.slice(at);
    for (const letter of LETTERS) slips.add(before + letter + from);
    if (!from) continue;
    slips.add(before + from.slice(1));
    for (const letter of LETTERS) slips.add(before + letter + from.slice(1));
    if (from.length > 1) slips.add(before + from[1] + from[0] + from.slice(2));
  }
  slips.delete(key);
  return [...slips];
}

/**
 * The one spelling among `spellings` that `typed` is a near-certain misspelling of: the closest that is a slip away,
 * or sounds the same and is spelt much alike. Null when none is, and when two are equally close.
 */
export function nearCertainSpelling(typed: string, spellings: Iterable<string>): string | null {
  const typedSound = soundKey(typed);
  let closest: { spelling: string; distance: number } | null = null;
  let isTied = false;
  for (const spelling of new Set(spellings)) {
    const distance = editDistance(typed, spelling);
    if (!isNearCertain(typed, spelling, distance, typedSound)) continue;
    if (closest && distance > closest.distance) continue;
    isTied = closest?.distance === distance;
    closest = { spelling, distance };
  }
  return closest && !isTied ? closest.spelling : null;
}

function isNearCertain(typed: string, spelling: string, distance: number, typedSound: string): boolean {
  // The start of a name is an unfinished answer, not a misspelling: completing it would give the name away.
  if (spelling.startsWith(typed)) return false;
  // The shorter of the two: a longer entry must not reach a short name ("Dunes" for Dune), nor a short entry a longer one.
  const length = Math.min(typed.length, spelling.length);
  if (length < CORRECTED_MIN_LENGTH) return false;
  if (distance <= SLIP_DISTANCE) return true;
  // No sound ("WWE") is no evidence: such spellings don't sound alike.
  return typedSound !== "" && soundKey(spelling) === typedSound && distance <= Math.floor(length / SOUND_ALIKE_LETTERS_PER_EDIT);
}

/** How many slips turn `from` into `to` (optimal string alignment distance). */
function editDistance(from: string, to: string): number {
  let twoBack: number[] = [];
  let previous = Array.from({ length: to.length + 1 }, (_, column) => column);
  for (let row = 1; row <= from.length; row++) {
    const current = [row];
    for (let column = 1; column <= to.length; column++) {
      const isSame = from[row - 1] === to[column - 1];
      const isSwap = row > 1 && column > 1 && from[row - 1] === to[column - 2] && from[row - 2] === to[column - 1];
      const edited = Math.min(previous[column]! + 1, current[column - 1]! + 1, previous[column - 1]! + (isSame ? 0 : 1));
      current.push(isSwap ? Math.min(edited, twoBack[column - 2]! + 1) : edited);
    }
    twoBack = previous;
    previous = current;
  }
  return previous[to.length]!;
}
