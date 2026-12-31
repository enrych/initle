// Which alias an entry that matched none was most likely meant as. A correction is offered only when it is clear, so
// a player can't fish for names with half an answer.

/** Shorter entries and aliases are never corrected: one letter off a four-letter name is another name as often as a slip. */
const TYPO_MIN_LENGTH = 5;
/** Longer entries are never corrected: a name that long is typed by the few who know it well. */
const TYPO_MAX_LENGTH = 40;
/** From this length on, a typo may be two edits away (a letter dropped and one swapped); shorter, one. */
const TWO_EDITS_MIN_LENGTH = 10;

/** An alias a typo may have been meant as: its match key, and its entity's views (null: added by hand). */
export type TypoCandidate = { matchKey: string; wikipediaViews: number | null };

/** Whether an entry of this match key can be a typo at all: outside these lengths nothing is looked up for it. */
export const canBeTypo = (typedKey: string) => typedKey.length >= TYPO_MIN_LENGTH && typedKey.length <= TYPO_MAX_LENGTH;

/** The most edits (Damerau-Levenshtein) a typo of this match key may be from the alias it was meant as. */
export const maxTypoEdits = (typedKey: string) => (typedKey.length >= TWO_EDITS_MIN_LENGTH ? 2 : 1);

/**
 * The candidate `typedKey` was clearly meant as: the closest by edits, then the best known. Null when none is close
 * enough, or when another spelling is as close: two different names a typo away are no clear correction. Candidates
 * of the same match key are one spelling, whose best-known entity is the one offered.
 */
export function correctionOf<T extends TypoCandidate>(typedKey: string, candidates: readonly T[]): T | null {
  const close = candidates.map((candidate) => ({ candidate, edits: editsBetween(typedKey, candidate.matchKey) })).filter(({ candidate, edits }) => isCloseEnough(typedKey, candidate.matchKey, edits));
  const ranked = close.sort((a, b) => a.edits - b.edits || (b.candidate.wikipediaViews ?? -1) - (a.candidate.wikipediaViews ?? -1));
  const [closest] = ranked;
  if (!closest) return null;
  const isTied = ranked.some(({ candidate, edits }) => edits === closest.edits && candidate.matchKey !== closest.candidate.matchKey);
  return isTied ? null : closest.candidate;
}

function isCloseEnough(typedKey: string, aliasKey: string, edits: number): boolean {
  // The start of a name is an unfinished answer, not a typo: completing it would give the name away.
  if (aliasKey.startsWith(typedKey)) return false;
  // The shorter of the two: a longer entry must not reach a short name ("Dunes" for Dune), nor a short entry a longer one.
  if (Math.min(typedKey.length, aliasKey.length) < TYPO_MIN_LENGTH) return false;
  return edits >= 1 && edits <= maxTypoEdits(typedKey);
}

/** How many edits turn `from` into `to`: a letter dropped, added or replaced, or two neighbours swapped (optimal string alignment). */
export function editsBetween(from: string, to: string): number {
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
