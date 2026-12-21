// What a player is shown of a puzzle they're playing (Daily and Solo): the rules the two share.
import { CONFIG, type Item, buildBoard } from "@initle/core";

/** The stage from which the clue shows. */
export const CLUE_STAGE = 2;
/** The last stage: a guess made there that doesn't solve the puzzle ends the game. */
export const LAST_STAGE = CONFIG.STAGES - 1;

/** The clue at `stage`, or null before it is earned; always once the game is done. */
export const clueAt = (item: Item, stage: number, done: boolean) => (done || stage >= CLUE_STAGE ? item.hint : null);

/** The board at `stage` with these words found; the whole answer once the game is done. */
export const boardAt = (item: Item, stage: number, locked: readonly number[], done: boolean) => buildBoard(item.text, stage, new Set(locked), done);

/** A board before any guess. */
export const freshBoard = (item: Item) => buildBoard(item.text, 0, new Set(), false);

/** What only a finished puzzle shows: the answer and its "About this", if it has one. */
export const ended = (item: Item) => ({ answer: item.text, ...(item.about ? { about: item.about } : {}) });
