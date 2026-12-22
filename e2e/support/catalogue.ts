// What a bot that knows a pack by heart knows: its answers, read once from their owner (the default Worker's D1) by
// global setup, before the Worker starts. A round's board tells such a bot which one it is playing.
import { buildBoard, type BoardTile } from "@initle/core";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { WORKERS_DIR } from "./workers";

/** The pack whose answers the bots know. */
export const KNOWN_PACK = "idioms";
export const KNOWN_ANSWERS_FILE = `${WORKERS_DIR}/known-answers.json`;

/** The answers of KNOWN_PACK that show `board` at `stage`, before any word is found. */
export function answersShowing(board: BoardTile[], stage: number): string[] {
  const answers: string[] = JSON.parse(readFileSync(KNOWN_ANSWERS_FILE, "utf8"));
  return answers.filter((answer) => isDeepStrictEqual(buildBoard(answer, stage, new Set(), false), board));
}
