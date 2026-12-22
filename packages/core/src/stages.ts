// What each stage of a puzzle shows and is worth. Stage 0 shows initials only; every wrong guess or timer tick moves on.
import { CONFIG } from "./config";

/** From this stage on, the board shows each word's length. */
const LENGTHS_STAGE = 1;
/** From this stage on, the hint is shown. */
const HINT_STAGE = 2;
/** From this stage on, words of 3+ letters show their last letter. */
const LAST_LETTER_STAGE = 3;
/** From this stage on, every other letter is shown. */
const ALTERNATE_LETTERS_STAGE = 4;

const LAST_STAGE_POINTS: number = CONFIG.STAGE_POINTS[CONFIG.STAGE_POINTS.length - 1]!;

/** Points for solving at a stage; past the table, the last (lowest) value. */
export function stagePoints(stage: number): number {
  return CONFIG.STAGE_POINTS[stage] ?? LAST_STAGE_POINTS;
}

export const isHintShown = (stage: number): boolean => stage >= HINT_STAGE;

/** The last stage: a miss there ends the puzzle, and no hint is left to ask for. */
export const LAST_STAGE = CONFIG.STAGES - 1;

export const isLastStage = (stage: number): boolean => stage >= LAST_STAGE;

export const areLengthsShown = (stage: number): boolean => stage >= LENGTHS_STAGE;

/** Which characters of a word are visible at a reveal stage. */
export function revealedPositions(len: number, stage: number): Set<number> {
  const shown = new Set<number>([0]);
  if (stage >= LAST_LETTER_STAGE && len >= 3) shown.add(len - 1);
  if (stage >= ALTERNATE_LETTERS_STAGE) for (let i = 0; i < len; i += 2) shown.add(i);
  return shown;
}
