// A name's initials and the keys it is matched by, the rows of name_spellings: one owner for the importer, the server
// and the web.
import { soundKey } from "./sound-key";
import { isHyphenatedPhrase, splitWords, type Word } from "./words";

/** One accepted way to type a name: its initials ("SM") and its match key ("spiderman"). */
export type NameSpelling = { initials: string; matchKey: string; soundKey: string };

/** Every accepted initials reading of a name ("Spider-Man": S and SM); none when it has digits or another script. */
export function initialsReadings(name: string): string[] {
  return unique(variantsOf(name).map(initialsOf));
}

/** The normalised text: lowercase letters (and any digits typed), with no spaces, so spacing and dots never matter. */
export function matchKey(text: string): string {
  return splitWords(text)
    .words.map((word) => word.parts.join(""))
    .join("");
}

/** A name's rows: one per initials reading, all with the same match key. */
export function spellingsOf(name: string): NameSpelling[] {
  const key = matchKey(name);
  return initialsReadings(name).map((initials) => ({ initials, matchKey: key, soundKey: soundKey(key) }));
}

/** Past this many hyphenated words, a name is read only all joined and all split: each one doubles the readings. */
export const MAX_HYPHENATED_WORDS_READ_EACH_WAY = 3;

/** The name's words, once per way of reading its hyphenated words (split or joined); none when it's left out. */
function variantsOf(name: string): string[][] {
  const { words, hasDigits, hasOtherScript } = splitWords(name);
  if (hasDigits || hasOtherScript || !words.length) return [];
  if (words.filter((word) => readingsOfWord(word).length > 1).length > MAX_HYPHENATED_WORDS_READ_EACH_WAY)
    return [words.flatMap((word) => readingsOfWord(word)[0]!), words.flatMap((word) => word.parts)];
  return words.reduce<string[][]>((variants, word) => variants.flatMap((variant) => readingsOfWord(word).map((reading) => [...variant, ...reading])), [[]]);
}

/** A word as one word, and a hyphenated word also as its parts; a hyphenated phrase only as its parts. */
function readingsOfWord(word: Word): string[][] {
  if (word.parts.length === 1 || isHyphenatedPhrase(word)) return [word.parts];
  return [[word.parts.join("")], word.parts];
}

const initialsOf = (words: readonly string[]) => words.map((word) => word[0]!.toUpperCase()).join("");

const unique = (values: readonly string[]) => [...new Set(values)].sort();
