// Puzzles live in D1 (packs, puzzles); the server reads them on demand (apps/server/src/content.ts). This file holds the
// rules they're checked against.
import { shuffle } from "./random";
import { initials, phraseKey, wordKey, wordTokens } from "./text";
import type { Item } from "./types";

/** `count` puzzles of `pool` in random order, drawn from `random`. */
export function pickItems(pool: Item[], count: number, random: () => number = Math.random): Item[] {
  return shuffle(pool, random).slice(0, count);
}

// Common words a hint may share with its answer without giving it away.
const COMMON = new Set(["your", "you", "before", "have", "than", "what", "with", "from", "that", "this", "they", "them", "when", "there", "then", "more", "its", "it", "are", "for", "not", "all", "one", "can", "cant", "dont"]);

/**
 * Why each puzzle can't be played, by id: fewer than two words, a hint that gives away an answer word, or the
 * same answer as an earlier puzzle of its pack (the first one stays). Puzzles not listed are fine.
 */
export function puzzleProblems(items: readonly Item[]): Map<string, string> {
  const problems = new Map<string, string>();
  const seen = new Set<string>();
  for (const item of items) {
    const hintKeys = new Set(item.hint.split(/\s+/).map((w) => wordKey(w)));
    const leaked = wordTokens(item.text).filter((w) => w.key.length >= 3 && !w.dim && !COMMON.has(w.key) && hintKeys.has(w.key));
    const key = `${item.pack}:${phraseKey(item.text)}`;
    if (initials(item.text).split(" ").length < 2) problems.set(item.id, "fewer than two words");
    else if (leaked.length) problems.set(item.id, `hint gives away "${leaked.map((w) => w.letters).join(" ")}"`);
    else if (seen.has(key)) problems.set(item.id, "same answer as another puzzle in its pack");
    seen.add(key);
  }
  return problems;
}
