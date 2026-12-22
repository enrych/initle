// Text handling: tokenizing titles into initials boards, normalizing, fuzzy matching.

const NUMBER_WORDS: Record<string, string> = {
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
  seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12",
  thirteen: "13", fourteen: "14", fifteen: "15", sixteen: "16", seventeen: "17",
  eighteen: "18", nineteen: "19", twenty: "20", hundred: "100", thousand: "1000",
};

/** Words shown dimmed on the board: they count, but carry little information. */
export const DIM_WORDS = new Set(["a", "an", "the", "of", "and", "to", "in", "on", "at", "is"]);

const ARTICLES = new Set(["a", "an", "the"]);

/** Punctuation kept on the board as its own tile. */
const BOARD_PUNCT = new Set([":", "–", "—", "-"]);

export type WordToken = {
  kind: "word";
  /** Index among word tokens only. */
  index: number;
  /** Alphanumeric characters of the word, as written (case kept). */
  letters: string;
  /** Matching key: lowercase, no diacritics, digits for number words. */
  key: string;
  dim: boolean;
  numeric: boolean;
};
export type PunctToken = { kind: "punct"; text: string };
export type Token = WordToken | PunctToken;

export function stripDiacritics(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "");
}

/** Normalize a single word into its matching key. */
export function wordKey(raw: string): string {
  const base = stripDiacritics(raw)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]/g, "");
  return NUMBER_WORDS[base] ?? base;
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  for (const chunk of text.trim().split(/\s+/)) {
    if (!chunk) continue;
    if (BOARD_PUNCT.has(chunk)) {
      tokens.push({ kind: "punct", text: chunk });
      continue;
    }
    if (chunk === "&") {
      tokens.push({ kind: "word", index: index++, letters: "&", key: "and", dim: true, numeric: false });
      continue;
    }
    const letters = stripDiacritics(chunk).replace(/[^A-Za-z0-9]/g, "");
    if (!letters) continue; // stray punctuation like "," or "!"
    const key = wordKey(chunk);
    tokens.push({
      kind: "word",
      index: index++,
      letters,
      key,
      dim: DIM_WORDS.has(key),
      numeric: /^[0-9]+$/.test(letters),
    });
    // A trailing colon/dash is kept as its own tile: "Rings:" -> "Rings", ":"
    const trailing = chunk.match(/([:–—])$/);
    if (trailing?.[1]) tokens.push({ kind: "punct", text: trailing[1] });
  }
  return tokens;
}

export function wordTokens(text: string): WordToken[] {
  return tokenize(text).filter((t): t is WordToken => t.kind === "word");
}

/** Initials string, e.g. "T L O T R : T T T". */
export function initials(text: string): string {
  return tokenize(text)
    .map((t) => (t.kind === "punct" ? t.text : t.numeric ? t.letters : t.letters[0]!.toUpperCase()))
    .join(" ");
}

/** Phrase key for whole-answer comparison: words joined, leading article dropped. */
export function phraseKey(text: string): string {
  const keys = text
    .trim()
    .split(/\s+/)
    .map(wordKey)
    .filter(Boolean);
  if (keys.length > 1 && ARTICLES.has(keys[0]!)) keys.shift();
  return keys.join(" ");
}

/** Optimal string alignment distance (Levenshtein + adjacent transpositions). */
export function osaDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      }
      d[i]![j] = v;
    }
  }
  return d[m]![n]!;
}

/** Answer words this long or longer accept a guess with one typo. */
const TYPO_WORD_MIN_LENGTH = 5;
/** Whole answers whose key is this long or longer accept a guess this close (a share of the key's length). */
const FUZZY_PHRASE_MIN_LENGTH = 10;
const FUZZY_PHRASE_TYPO_SHARE = 0.08;

/** Does a guessed word match an answer word? Long enough words allow one typo. */
export function wordsMatch(answerKey: string, guessKey: string): boolean {
  if (!answerKey || !guessKey) return false;
  if (answerKey === guessKey) return true;
  return answerKey.length >= TYPO_WORD_MIN_LENGTH && osaDistance(answerKey, guessKey) <= 1;
}

export type GuessResult = {
  /** Word indexes newly locked by this guess. */
  newlyLocked: number[];
  /** True if the guess (plus earlier locks) solves the whole answer. */
  solved: boolean;
};

/**
 * Evaluate a guess. Each guessed word can lock one not-yet-locked answer word it matches, so progress accumulates
 * across guesses. A whole match of the answer or an alias (allowing a few typos in a long one) locks every word.
 */
export function evaluateGuess(answer: string, aliases: readonly string[], guess: string, alreadyLocked: readonly number[]): GuessResult {
  const words = wordTokens(answer);
  const locked = new Set(alreadyLocked);
  const newlyLocked = matchWords(words, guess, locked);
  for (const index of newlyLocked) locked.add(index);
  if (matchesWholeAnswer([answer, ...aliases], guess)) {
    const rest = words.map((word) => word.index).filter((index) => !locked.has(index));
    newlyLocked.push(...rest);
    for (const index of rest) locked.add(index);
  }
  return { newlyLocked, solved: locked.size === words.length };
}

/** Answer words (not yet in `locked`) each matched by its own guessed word, in answer order. */
function matchWords(words: WordToken[], guess: string, locked: ReadonlySet<number>): number[] {
  const guessKeys = guess.trim().split(/\s+/).map(wordKey).filter(Boolean);
  const usedGuessWords = new Set<number>();
  const matched: number[] = [];
  for (const word of words) {
    if (locked.has(word.index)) continue;
    const guessWord = guessKeys.findIndex((key, i) => !usedGuessWords.has(i) && wordsMatch(word.key, key));
    if (guessWord < 0) continue;
    usedGuessWords.add(guessWord);
    matched.push(word.index);
  }
  return matched;
}

function matchesWholeAnswer(answers: string[], guess: string): boolean {
  const guessKey = phraseKey(guess);
  return answers.some((answer) => {
    const key = phraseKey(answer);
    if (key === guessKey) return true;
    return key.length >= FUZZY_PHRASE_MIN_LENGTH && osaDistance(key, guessKey) <= Math.ceil(key.length * FUZZY_PHRASE_TYPO_SHARE);
  });
}

/** The character a word stands for on an initials board, uppercased ("&" stays "&"). */
export const wordInitial = (word: WordToken): string => word.letters[0]!.toUpperCase();

/** Does `word` fit the board's `initial`? An "&" is matched by "&" or "and". */
export function fitsInitial(initial: string, word: WordToken): boolean {
  if (initial === "&") return word.key === "and" || word.letters === "&";
  return wordInitial(word) === initial;
}

/** Does a fake expansion fit these initials: one word per initial, each starting with it? */
export function fakeMatchesInitials(initials: readonly string[], fake: string): boolean {
  const words = wordTokens(fake);
  return words.length === initials.length && words.every((word, i) => fitsInitial(initials[i]!, word));
}

/** Does a fake expansion fit the answer's initials (same word count, same first characters)? */
export function fitsInitials(answer: string, fake: string): boolean {
  return fakeMatchesInitials(wordTokens(answer).map(wordInitial), fake);
}
