// Puzzles live in D1 (packs, puzzles); the server reads them on demand (apps/server/src/catalogue/). This file holds the
// rules they're checked against.
import { initials, phraseKey, wordKey, wordTokens } from "./text";
import type { Puzzle } from "./types";

// Common words a hint may share with its answer without giving it away.
const COMMON = new Set(["your", "you", "before", "have", "than", "what", "with", "from", "that", "this", "they", "them", "when", "there", "then", "more", "its", "it", "are", "for", "not", "all", "one", "can", "cant", "dont"]);

/** Why a puzzle can't be played. */
export const PuzzleProblemReason = {
  FEWER_THAN_TWO_WORDS: "fewer than two words",
  HINT_GIVES_AWAY: "hint gives away an answer word",
  SAME_ANSWER_IN_PACK: "same answer as another puzzle in its pack",
} as const;
export type PuzzleProblemReason = (typeof PuzzleProblemReason)[keyof typeof PuzzleProblemReason];

/** A reason from the fixed few, and what it is about (the answer words a hint gives away). */
export type PuzzleProblem = { reason: PuzzleProblemReason; detail?: string };

/** Shown as one line: "hint gives away an answer word (Forrest)". */
export const puzzleProblemText = (problem: PuzzleProblem): string => (problem.detail ? `${problem.reason} (${problem.detail})` : problem.reason);

/** Why this answer with this hint can't be played on its own (fewer than two words, a hint that gives a word away), or null. */
export function puzzleProblem(answer: string, hint: string): PuzzleProblem | null {
  if (initials(answer).split(" ").length < 2) return { reason: PuzzleProblemReason.FEWER_THAN_TWO_WORDS };
  const hintKeys = new Set(hint.split(/\s+/).map((w) => wordKey(w)));
  const leaked = wordTokens(answer).filter((w) => w.key.length >= 3 && !w.dim && !COMMON.has(w.key) && hintKeys.has(w.key));
  if (leaked.length) return { reason: PuzzleProblemReason.HINT_GIVES_AWAY, detail: leaked.map((w) => w.letters).join(" ") };
  return null;
}

/**
 * Why each puzzle can't be played, by id: puzzleProblem's, or the same answer as an earlier puzzle of its pack (the
 * first one stays). Puzzles not listed are fine.
 */
export function puzzleProblems(items: readonly Puzzle[]): Map<string, PuzzleProblem> {
  const problems = new Map<string, PuzzleProblem>();
  const seen = new Set<string>();
  for (const item of items) {
    const key = `${item.pack}:${phraseKey(item.text)}`;
    const problem = puzzleProblem(item.text, item.hint) ?? (seen.has(key) ? { reason: PuzzleProblemReason.SAME_ANSWER_IN_PACK } : null);
    if (problem) problems.set(item.id, problem);
    seen.add(key);
  }
  return problems;
}
