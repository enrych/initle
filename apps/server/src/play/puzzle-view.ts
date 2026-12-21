// What a player is shown of a puzzle they're playing (Daily and Solo): the rules the two share.
import { type Puzzle, buildBoard, isHintShown } from "@initle/core";

/** The clue at `stage`, or null before it is earned; always once the game is done. */
export const clueAt = (item: Puzzle, stage: number, done: boolean) => (done || isHintShown(stage) ? item.hint : null);

/** The board at `stage` with these words found; the whole answer once the game is done. */
export const boardAt = (item: Puzzle, stage: number, locked: readonly number[], done: boolean) => buildBoard(item.text, stage, new Set(locked), done);

/** A board before any guess. */
export const freshBoard = (item: Puzzle) => buildBoard(item.text, 0, new Set(), false);

/** What only a finished puzzle shows: the answer and its "About this", if it has one. */
export const ended = (item: Puzzle) => ({ answer: item.text, ...(item.about ? { about: item.about } : {}) });
