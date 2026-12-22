// The puzzles D1 has, indexed the ways an import matches a title to one: by source, unique across all packs
// (puzzles_source), else by answer or alias within its pack.
import { phraseKey } from "@initle/core";
import type { PuzzleInD1 } from "./d1";

export type PuzzlesInD1 = {
  inPack: (pack: string) => readonly PuzzleInD1[];
  findBySource: (source: string) => PuzzleInD1 | undefined;
  findByAnswer: (pack: string, answer: string) => PuzzleInD1 | undefined;
};

export function indexPuzzlesInD1(puzzles: readonly PuzzleInD1[]): PuzzlesInD1 {
  const byPack = new Map<string, PuzzleInD1[]>();
  const bySource = new Map<string, PuzzleInD1>();
  const byAnswer = new Map<string, PuzzleInD1>();
  for (const puzzle of puzzles) {
    const packPuzzles = byPack.get(puzzle.pack) ?? [];
    packPuzzles.push(puzzle);
    byPack.set(puzzle.pack, packPuzzles);
    if (puzzle.source) bySource.set(puzzle.source, puzzle);
    for (const key of answerKeys(puzzle.answer, puzzle.aliases)) byAnswer.set(answerInPack(puzzle.pack, key), puzzle);
  }
  return {
    inPack: (pack) => byPack.get(pack) ?? [],
    findBySource: (source) => bySource.get(source),
    findByAnswer: (pack, answer) => byAnswer.get(answerInPack(pack, phraseKey(answer))),
  };
}

/** Every key an answer is known by: its own and its aliases'. */
export const answerKeys = (answer: string, aliases: readonly string[]) => [answer, ...aliases].map(phraseKey);

const answerInPack = (pack: string, key: string) => `${pack}:${key}`;
