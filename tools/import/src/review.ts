// Step 3, review: check a batch against D1 again (it may have changed since the build) and rewrite review.md, marking
// what D1 has now. The owner reads review.md and edits batch.json if needed.
import { join } from "node:path";
import { phraseKey } from "@initle/core";
import { readBatch, writeBatch, type Batch, type Puzzle } from "./batch";
import { answerKeys } from "./build";
import { announceReads, readExisting, readSources, type Database, type Existing } from "./d1";
import { findPack } from "./packs";

export async function reviewStep(dir: string, db: Database): Promise<void> {
  const batch = await readBatch(dir);
  const found = recheck(batch, db);
  await writeBatch(dir, batch, new Set(found.keys()));
  for (const pack of Object.keys(batch.packs)) {
    const puzzles = batch.puzzles.filter((p) => p.pack === pack).length;
    const rejects = batch.rejects.filter((r) => r.pack === pack).length;
    console.log(`${pack}: ${puzzles} new, ${rejects} rejected`);
  }
  console.log(found.size ? `${found.size} of them are in D1 now: ${describeFound(found)}` : "None of them is in D1 yet.");
  console.log(`Review: ${join(dir, "review.md")}`);
}

/** The batch's puzzles D1 has now: source → the id D1 has it as. */
export function recheck(batch: Batch, db: Database): Map<string, string> {
  announceReads(db);
  const existing = Object.keys(batch.packs).flatMap((pack) => readExisting(findPack(pack).id, db).map((e) => ({ ...e, pack })));
  return alreadyInD1(batch.puzzles, existing, readSources(db));
}

/** Puzzles D1 has now: the same source in any pack (`sourcesInD1`: source → puzzle id), or the same answer in the pack. */
export function alreadyInD1(puzzles: readonly Puzzle[], existing: readonly (Existing & { pack: string })[], sourcesInD1: ReadonlyMap<string, string>): Map<string, string> {
  const idByAnswer = new Map(existing.flatMap((e) => answerKeys(e.answer, e.aliases).map((key) => [`${e.pack}:${key}`, e.id] as const)));
  const found = new Map<string, string>();
  for (const p of puzzles) {
    const id = sourcesInD1.get(p.source) ?? idByAnswer.get(`${p.pack}:${phraseKey(p.answer)}`);
    if (id) found.set(p.source, id);
  }
  return found;
}

/** "wikidata:Q1 (movies-3), wikidata:Q2 (tv-4)". */
export const describeFound = (found: Map<string, string>) => [...found].map(([source, id]) => `${source} (${id})`).join(", ");
