import type { BoardTile, DailyAttempt, DailyGuessResult, DailyPuzzle, DailyStats } from "@initle/core/client";
import { store } from "../../shared/storage/storage";

export type DayState = {
  day: number;
  stage: number;
  locked: number[];
  board: BoardTile[];
  hint: string | null;
  attempts: DailyAttempt[];
  done: boolean;
  solved: boolean;
  answer: string | null;
  /** The puzzle's blurb, once done. Missing in games saved before it existed. */
  about?: string | null;
  stats: DailyStats | null;
  /** The server's signed copy of stage + locked. Missing in games saved before it existed: those restart at stage 0. */
  progress?: string | null;
};

export const dayStateKey = (day: number) => `initle:daily:${day}`;

/** The state to show for a puzzle: the server's copy of today's game wins over this device's (see `startState`). */
export function loadDayState(puzzle: DailyPuzzle): DayState {
  return startState(puzzle, readSavedDayState(puzzle.day));
}

export function saveDayState(state: DayState): void {
  store.set(dayStateKey(state.day), state);
}

/** The game after a guess: the server's answer, with the guess list chosen by the caller. */
export function applyGuessResult(state: DayState, result: DailyGuessResult, attempts: DailyAttempt[]): DayState {
  return {
    ...state,
    stage: result.stage,
    locked: result.locked,
    board: result.board,
    hint: result.hint ?? state.hint,
    attempts,
    done: result.done,
    solved: result.solved,
    answer: result.answer ?? null,
    about: result.about ?? null,
    stats: result.stats ?? null,
    progress: result.progress ?? null,
  };
}

/** This device's saved game of `day`. Games saved before the stats came as byStage carry s0…s4: those stats are dropped. */
function readSavedDayState(day: number): DayState | null {
  const saved = store.get<DayState | null>(dayStateKey(day), null);
  if (!saved || saved.stats === null || Array.isArray(saved.stats?.byStage)) return saved;
  return { ...saved, stats: null };
}

/**
 * Today's game belongs to the account and the server keeps it: its copy wins over this device's. Guests without an
 * account and archive days (`game` absent) keep their own.
 */
function startState(p: DailyPuzzle, saved: DayState | null): DayState {
  const fresh: DayState = { day: p.day, stage: 0, locked: [], board: p.board, hint: null, attempts: [], done: false, solved: false, answer: null, stats: null };
  const g = p.game;
  if (g === undefined) return saved ?? fresh;
  if (!g) return fresh;
  // Begun before the server kept the guesses typed: this device's copy has them (and the words found).
  if (saved && !g.done && g.attempts.length === 0 && saved.stage === g.stage) return saved;
  return {
    day: p.day,
    stage: g.stage,
    locked: g.locked,
    board: g.board,
    hint: g.hint,
    // A game finished before the server kept the guesses typed has none there: this device's copy may.
    attempts: g.attempts.length === 0 && saved?.attempts.length ? saved.attempts : g.attempts,
    done: g.done,
    solved: g.solved,
    answer: g.answer ?? null,
    about: g.about ?? null,
    stats: g.stats ?? null,
    progress: saved?.progress ?? null,
  };
}
