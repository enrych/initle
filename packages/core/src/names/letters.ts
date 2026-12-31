// How many letters a game's initials have: the player's pick in Solo, the host's in a room. The Daily has no pick.

/** Initials of `min` to `max` letters, both included. */
export type LettersRange = { min: number; max: number };

/**
 * The widest pick. A draw for a pick looks at every string of its lengths (apps/server/src/names/initials-draw.ts):
 * 18,278 up to three letters, 475,254 up to four. On the full names data every playable initials but one has three
 * letters or fewer.
 */
export const PICKABLE_LETTERS: LettersRange = { min: 1, max: 3 };

/** The lengths in `range`, shortest first. */
export const lettersIn = (range: LettersRange): number[] => Array.from({ length: range.max - range.min + 1 }, (_, k) => range.min + k);

export const isSameLetters = (a: LettersRange, b: LettersRange): boolean => a.min === b.min && a.max === b.max;

/** Whether every length `inner` takes is one `outer` takes. */
export const isLettersWithin = (inner: LettersRange, outer: LettersRange): boolean => outer.min <= inner.min && inner.max <= outer.max;

/** `range` brought within `bounds`: each end moved to the nearest length `bounds` takes. */
export function clampLetters(range: LettersRange, bounds: LettersRange): LettersRange {
  const clamp = (letters: number) => Math.min(Math.max(letters, bounds.min), bounds.max);
  return { min: clamp(range.min), max: clamp(range.max) };
}
