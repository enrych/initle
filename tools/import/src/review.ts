// Review: check a batch against D1 again (it may have changed since the build) and rewrite review.md, marking what D1
// has now. The owner reads review.md and edits batch.json if needed.
import { join } from "node:path";
import { countOfPack, type Puzzle } from "./batch";
import { readBatch, writeBatch } from "./batch-files";
import { announceReads, readPuzzles, type Database } from "./d1";
import { findByKeys, indexPuzzlesInD1, type PuzzlesInD1 } from "./in-d1";
import { titleKey } from "./title";

export async function reviewStep(dir: string, db: Database): Promise<void> {
  const batch = await readBatch(dir);
  const found = await recheck(batch.puzzles, db);
  await writeBatch(dir, batch, new Set(found.keys()));
  for (const pack of Object.keys(batch.packs)) console.log(`${pack}: ${countOfPack(batch.puzzles, pack)} new, ${countOfPack(batch.rejects, pack)} rejected`);
  console.log(found.size ? `${found.size} of them are in D1 now: ${describeFound(found)}` : "None of them is in D1 yet.");
  console.log(`Review: ${join(dir, "review.md")}`);
}

/** The puzzles D1 has now: title key (titleKey) → the id D1 has it as. */
export async function recheck(puzzles: readonly Puzzle[], db: Database): Promise<Map<string, string>> {
  announceReads(db);
  return alreadyInD1(puzzles, indexPuzzlesInD1(await readPuzzles(db)));
}

/** Puzzles D1 has now: the same source or IMDb id in any pack, or the same answer in the pack. */
export function alreadyInD1(puzzles: readonly Puzzle[], inD1: PuzzlesInD1): Map<string, string> {
  const found = new Map<string, string>();
  for (const p of puzzles) {
    const puzzleInD1 = findByKeys(inD1, p) ?? inD1.findByAnswer(p.pack, p.answer);
    if (puzzleInD1) found.set(titleKey(p), puzzleInD1.id);
  }
  return found;
}

/** "wikidata:Q1 (movies-3), imdb:tt2 (bollywood-1000000000002)". */
export const describeFound = (found: ReadonlyMap<string, string>) => [...found].map(([source, id]) => `${source} (${id})`).join(", ");
