// A name's initials and the keys it is matched by: the rows of name_spellings (#135's technical design), one owner for
// the importer, the server and the web.
import { soundKey } from "./sound-key";
import { splitWords, type Word } from "./words";

/** One accepted way to type a name: its initials ("SM") and its match key ("spider man"). */
export type NameSpelling = { initials: string; matchKey: string; soundKey: string };

/** Every accepted initials reading of a name ("Spider-Man": S and SM); none when it has digits or another script. */
export function initialsReadings(name: string): string[] {
  return unique(variantsOf(name).map(initialsOf));
}

/** The normalised text: lowercase letters (and any digits typed), single spaces, a hyphenated word joined. */
export function matchKey(text: string): string {
  return splitWords(text).words.map((word) => word.parts.join("")).join(" ");
}

/**
 * A name's rows: each hyphen variant under its own initials (Spider Man: SM, Spiderman: S), and the name as written
 * (Spider-Man, keyed like Spiderman) under every reading, so the hyphen can be typed in any round it fits.
 */
export function nameSpellings(name: string): NameSpelling[] {
  const variants = variantsOf(name);
  const asWritten = matchKey(name);
  const rows = [...variants.map((variant) => ({ initials: initialsOf(variant), key: variant.join(" ") })), ...unique(variants.map(initialsOf)).map((initials) => ({ initials, key: asWritten }))];
  const seen = new Set<string>();
  const spellings: NameSpelling[] = [];
  for (const row of rows) {
    const id = `${row.initials}:${row.key}`;
    if (seen.has(id)) continue;
    seen.add(id);
    spellings.push({ initials: row.initials, matchKey: row.key, soundKey: soundKey(row.key) });
  }
  return spellings.sort((a, b) => compare(a.initials, b.initials) || compare(a.matchKey, b.matchKey));
}

/** Past this many hyphenated words, a name is read only all joined and all split: each one doubles the readings. */
export const MAX_HYPHENATED_WORDS_READ_EACH_WAY = 3;

/** The name's words, once per way of reading its hyphenated words (split or joined); none when it's left out. */
function variantsOf(name: string): string[][] {
  const { words, hasDigits, hasOtherScript } = splitWords(name);
  if (hasDigits || hasOtherScript || !words.length) return [];
  if (words.filter((word) => word.parts.length > 1).length > MAX_HYPHENATED_WORDS_READ_EACH_WAY)
    return [words.map((word) => word.parts.join("")), words.flatMap((word) => word.parts)];
  return words.reduce<string[][]>((variants, word) => variants.flatMap((variant) => readingsOfWord(word).map((reading) => [...variant, ...reading])), [[]]);
}

/** A word as one word, and a hyphenated word also as its parts. */
const readingsOfWord = (word: Word): string[][] => (word.parts.length > 1 ? [[word.parts.join("")], word.parts] : [word.parts]);

const initialsOf = (words: readonly string[]) => words.map((word) => word[0]!.toUpperCase()).join("");

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const unique = (values: readonly string[]) => [...new Set(values)].sort(compare);
