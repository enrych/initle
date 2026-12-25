// One account's game of one Daily: its daily_results row (the guess count and the result, `solved_at` or
// `failed_at`) and its guesses (daily_guesses). The words found are recomputed from the guesses.
import { CONFIG, type DailyAttempt, type Puzzle, cleanText, evaluateGuess } from "@initle/core";

/** `guesses` counts every guess the server took. */
export type DailyGame = { guesses: number; locked: number[]; attempts: DailyAttempt[]; done: boolean; solved: boolean };
export type GameRow = { guesses: number; attempts: DailyAttempt[]; solved_at: number | null; failed_at: number | null };

export const FRESH_GAME: DailyGame = { guesses: 0, locked: [], attempts: [], done: false, solved: false };

export function toGame(r: GameRow, item: Puzzle): DailyGame {
  const solved = r.solved_at !== null;
  return { guesses: r.guesses, attempts: r.attempts, locked: foundWords(item, r.attempts), solved, done: solved || r.failed_at !== null };
}

/** The words found by these attempts, in the order they were found: each guess replayed against the puzzle. */
export function foundWords(item: Puzzle, attempts: DailyAttempt[]): number[] {
  const locked: number[] = [];
  for (const a of attempts) locked.push(...evaluateGuess(item.text, item.aliases, cleanText(a.guess ?? ""), locked).newlyLocked);
  return locked;
}

/** The game after one more guess, and the words that guess found. */
export function playGuess(item: Puzzle, from: DailyGame, guess: string): { game: DailyGame; newlyLocked: number[] } {
  const result = evaluateGuess(item.text, item.aliases, cleanText(guess), from.locked);
  const guesses = from.guesses + 1;
  const game = {
    guesses,
    locked: [...from.locked, ...result.newlyLocked],
    attempts: [...from.attempts, { guess, newlyLocked: result.newlyLocked.length }],
    solved: result.solved,
    done: result.solved || guesses >= CONFIG.STAGES,
  };
  return { game, newlyLocked: result.newlyLocked };
}

/** The stage the board shows: the guesses made, or the last guess's once done. */
export const stageOf = (g: DailyGame) => (g.done ? g.guesses - 1 : g.guesses);
