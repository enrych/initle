// The character rules: how a name, or what a player types, splits into the words its initials count.
import { stripDiacritics } from "../text";

/** One word as typed: its parts, more than one when it's hyphenated ("Spider-Man": spider, man). Lowercase a-z and digits. */
export type Word = { parts: string[] };

// Small words that join a hyphenated phrase ("Mother-in-Law", "Attorney-at-Law"): such a phrase is words, never one word.
const JOINING_WORDS = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "into", "n", "of", "on", "or", "the", "to", "with"]);

/** Is this hyphenated word a phrase of words joined by a small one ("Mother-in-Law"), not a compound ("Spider-Man")? */
export function isHyphenatedPhrase(word: Word): boolean {
  return word.parts.slice(1).some((part) => JOINING_WORDS.has(part));
}

/** A text's words, and what leaves the name out of the index. */
export type Words = { words: Word[]; hasDigits: boolean; hasOtherScript: boolean };

/** Latin letters that Unicode doesn't decompose into a plain letter and a mark, as English spells them. */
const LATIN_SPELLINGS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ħ: "h", ŧ: "t", ŋ: "n" };
const LATIN_SPELLED = new RegExp(`[${Object.keys(LATIN_SPELLINGS).join("")}]`, "g");
const LONE_AND = "&";
// A colon ends a word even with no space after it: "She-Hulk:Attorney" is two words.
const COLON = /:/g;
const AND = "and";
// Hyphen-minus, hyphen, non-breaking hyphen, figure dash, en dash, em dash and minus sign: Wikipedia joins paired names
// with an en dash (Mexican–American War), and players type whichever their keyboard has.
const HYPHENS = /[-‐‑‒–—−]/;
// Dropped before letters are read: Unicode would spell some out (™ as TM).
const SYMBOLS = /\p{S}/gu;
const DIGIT = /\p{N}/u;
// Letters of another script. Modifier letters (the ʻokina of Oʻahu) are marks, dropped like other symbols.
const OTHER_SCRIPT_LETTER = /[\p{Lu}\p{Ll}\p{Lt}\p{Lo}]/u;
// A dot after a lone letter ends a word: J.K. is J and K, while Mr. and St. stay one word.
const DOTTED_LETTER = /(?<=^|[\s.])(\p{L})\./gu;

export function splitWords(text: string): Words {
  const words: Word[] = [];
  let hasDigits = false;
  let hasOtherScript = false;
  for (const chunk of text.replace(DOTTED_LETTER, "$1. ").replace(COLON, " ").split(/\s+/)) {
    if (chunk === LONE_AND) {
      words.push({ parts: [AND] });
      continue;
    }
    const parts: string[] = [];
    for (const raw of chunk.split(HYPHENS)) {
      const latin = toLatin(raw.replace(SYMBOLS, ""));
      if (DIGIT.test(latin)) hasDigits = true;
      if (OTHER_SCRIPT_LETTER.test(latin.replace(/[a-z]/g, ""))) hasOtherScript = true;
      const part = latin.replace(/[^a-z0-9]/g, "");
      if (part) parts.push(part);
    }
    if (parts.length) words.push({ parts });
  }
  return { words, hasDigits, hasOtherScript };
}

/** Accents dropped, then lowercase, with the undecomposable Latin letters spelled out. */
function toLatin(text: string): string {
  return stripDiacritics(text)
    .toLowerCase()
    .replace(LATIN_SPELLED, (letter) => LATIN_SPELLINGS[letter]!);
}
