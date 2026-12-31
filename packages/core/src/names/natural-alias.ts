// Which of an entity's aliases under some initials a reveal shows it by: the spelling people know it by, not a
// nickname or an acronym the names data also accepts ("Schwarzenegger" for Arnold Schwarzenegger under S, not "Arnie").
import { matchKey } from "./spellings";
import { splitWords } from "./words";

/** An alias in all capitals with at least this many letters reads as an acronym: "SMBND", "SD" (San Diego). */
const ACRONYM_MIN_LETTERS = 2;

/** How natural a spelling of the label an alias is, best first. */
const AliasFit = { LABEL_WORDS: 0, LABEL_FORM: 1, OTHER: 2, ACRONYM: 3 } as const;
type AliasFit = (typeof AliasFit)[keyof typeof AliasFit];

type RankedAlias = { alias: string; fit: AliasFit; wordsOfLabel: number; place: number };

/**
 * The alias of `label`'s entity to show, of `aliases` (in the order they were added): the longest run of the label's
 * own words ("Stallone" of Sylvester Stallone), else the label spelt another way ("Spiderman" of Spider-Man), else the
 * shortest alias that isn't an acronym, else the first acronym. Ties go to the alias added first.
 */
export function naturalAlias(label: string, aliases: readonly [string, ...string[]]): string {
  return findMostNatural(label, aliases).alias;
}

/**
 * The naturalAlias of `aliases` when it reads as the label (a run of its words, or the label spelt another way), so a
 * player who knows the entity recognises it; null when only a nickname, a foreign form or an acronym fits.
 */
export function recognisableAlias(label: string, aliases: readonly [string, ...string[]]): string | null {
  const best = findMostNatural(label, aliases);
  return best.fit === AliasFit.LABEL_WORDS || best.fit === AliasFit.LABEL_FORM ? best.alias : null;
}

function findMostNatural(label: string, aliases: readonly [string, ...string[]]): RankedAlias {
  const labelWords = wordsOf(label);
  const labelKey = matchKey(label);
  const ranked = aliases.map((alias, place) => rankAlias(alias, place, labelWords, labelKey));
  return ranked.sort(compareRanked)[0]!;
}

function rankAlias(alias: string, place: number, labelWords: readonly string[], labelKey: string): RankedAlias {
  const words = wordsOf(alias);
  if (isRunOf(words, labelWords)) return { alias, fit: AliasFit.LABEL_WORDS, wordsOfLabel: words.length, place };
  if (matchKey(alias) === labelKey) return { alias, fit: AliasFit.LABEL_FORM, wordsOfLabel: 0, place };
  return { alias, fit: isAcronym(alias) ? AliasFit.ACRONYM : AliasFit.OTHER, wordsOfLabel: 0, place };
}

/** Best fit first; then more of the label's words, then the shorter alias, then the one added first. */
function compareRanked(a: RankedAlias, b: RankedAlias): number {
  return a.fit - b.fit || b.wordsOfLabel - a.wordsOfLabel || a.alias.length - b.alias.length || a.place - b.place;
}

/** A name's words as its initials read them, hyphenated ones as their parts: "Spider-Man" and "Spider Man" alike. */
const wordsOf = (name: string): string[] => splitWords(name).words.flatMap((word) => word.parts);

/** Are `words` some of `labelWords`, one after another? */
function isRunOf(words: readonly string[], labelWords: readonly string[]): boolean {
  if (words.length === 0) return false;
  for (let start = 0; start + words.length <= labelWords.length; start++) {
    if (words.every((word, k) => labelWords[start + k] === word)) return true;
  }
  return false;
}

function isAcronym(alias: string): boolean {
  const letters = alias.replace(/\P{L}/gu, "");
  return letters.length >= ACRONYM_MIN_LETTERS && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}
