// Puzzles live in D1 (packs, puzzles: #31); the server reads them on demand (apps/server/src/content.ts). This file holds the
// rules they're checked against, and the Daily's calendar.
import { shuffle } from "./random";
import { initials, phraseKey, wordKey, wordTokens } from "./text";
import { DAY_MS } from "./time";
import type { Item } from "./types";

/** Shuffle `pool` with an injectable random source. */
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

// ---------- Daily ----------

/** Day 1 is 2026-11-01 (UTC). */
export const DAILY_EPOCH = Date.UTC(2026, 10, 1);

export function dayNumber(at: number): number {
  return Math.floor((at - DAILY_EPOCH) / DAY_MS) + 1;
}

/** A Daily's calendar date (`puzzles.daily_date`). */
export function dayDate(day: number): string {
  return new Date(DAILY_EPOCH + (day - 1) * DAY_MS).toISOString().slice(0, 10);
}
