import type { BoardTile } from "@initle/core/client";
import type { GuessLine } from "../components/GuessHistory";
import { stagePoints } from "../components/StagePips";
import type { SoloPuzzle } from "../lib/api";
import { store } from "../lib/storage";

export type SoloPuzzleState = {
  id: string;
  pack: string;
  wordCount: number;
  board: BoardTile[];
  stage: number;
  locked: number[];
  hint: string | null;
  attempts: GuessLine[];
  done: boolean;
  solved: boolean;
  answer: string | null;
  /** The puzzle's blurb, once done. */
  about?: string | null;
  points: number;
  /** The server's signed copy of stage + locked. Missing in puzzles saved before it existed: those restart at stage 0. */
  progress?: string | null;
};
export type Run = { score: number; solved: number; played: number; streak: number; bestStreak: number };
export type SoloState = { packs: string[]; run: Run | null; current: SoloPuzzleState | null; best: { score: number; streak: number; solved: number } };

const SOLO_KEY = "initle:solo";
const DEFAULT_PACKS = ["idioms", "movies"];
const STREAK_BONUS_PER_SOLVE = 10;
const STREAK_BONUS_MAX_SOLVES = 10;
/** Custom packs were removed; their ids started with this. */
const CUSTOM_PACK_PREFIX = "c_";

export const emptyRun = (): Run => ({ score: 0, solved: 0, played: 0, streak: 0, bestStreak: 0 });
const initialState = (): SoloState => ({ packs: DEFAULT_PACKS, run: null, current: null, best: { score: 0, streak: 0, solved: 0 } });

/** Points for a solve: the same stage scale as Classic, plus a bonus for consecutive solves (capped). */
export function pointsFor(stage: number, streak: number): number {
  return stagePoints(stage) + Math.min(streak, STREAK_BONUS_MAX_SOLVES) * STREAK_BONUS_PER_SOLVE;
}

/**
 * A save is only rewritten when Solo is opened, so devices that haven't opened it since may still hold the older
 * shapes below; reading them here is the migration, and it can't be dropped without losing those players' bests.
 */
export function loadSoloState(): SoloState {
  // Older saves also hold `seen` (the puzzles had): dropped, the server keeps that now.
  const { seen: _seen, ...saved } = { ...initialState(), ...store.get<Partial<SoloState> & { seen?: unknown }>(SOLO_KEY, {}) };
  const packs = saved.packs.filter((id) => !id.startsWith(CUSTOM_PACK_PREFIX));
  return { ...saved, packs: packs.length ? packs : DEFAULT_PACKS };
}

export function saveSoloState(state: SoloState): void {
  store.set(SOLO_KEY, state);
}

export function newPuzzleState(puzzle: SoloPuzzle): SoloPuzzleState {
  return { id: puzzle.id, pack: puzzle.pack, wordCount: puzzle.wordCount, board: puzzle.board, stage: 0, locked: [], hint: null, attempts: [], done: false, solved: false, answer: null, points: 0 };
}

/** The run after a puzzle ends: scored and the streak grown when solved, the streak reset when not. */
export function finishPuzzle(state: SoloState, puzzle: SoloPuzzleState, solved: boolean): SoloState {
  const run = { ...(state.run ?? emptyRun()) };
  run.played++;
  let points = 0;
  if (solved) {
    points = pointsFor(puzzle.stage, run.streak);
    run.score += points;
    run.solved++;
    run.streak++;
    run.bestStreak = Math.max(run.bestStreak, run.streak);
  } else run.streak = 0;
  return { ...state, run, current: { ...puzzle, done: true, solved, points } };
}
