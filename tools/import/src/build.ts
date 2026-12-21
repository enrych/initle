// Build: each pack's cached items → new puzzles, most popular first, and every item left out with why. It writes a
// batch for review; nothing is published.
import { basename, join, resolve } from "node:path";
import { phraseKey } from "@initle/core";
import { countOfPack, type Batch, type PackSummary, type Puzzle, type Refresh, type Reject } from "./batch";
import { BATCHES_DIR, writeBatch } from "./batch-files";
import { announceReads, readPuzzles, type Database, type PuzzleInD1 } from "./d1";
import { byPopularity, loadPack, type CachedPack, type RawItem } from "./fetch";
import { answerKeys, indexPuzzlesInD1, type PuzzlesInD1 } from "./in-d1";
import { FLOOR, type Pack } from "./packs";
import { makeAbout, makeHint, normaliseTitle, type Result } from "./puzzle";
import { thresholdsTable } from "./review-markdown";
import { sourceOf } from "./source";
import { createWikidataClient } from "./wikidata";

type BuildOptions = { threshold?: number; limit?: number };
type PackItems = { pack: Pack; cached: CachedPack };
/** What a batch is built from: each pack's cached items, and the puzzles D1 has. */
export type BuildInput = { packs: PackItems[]; inD1: PuzzlesInD1 };

const ALREADY_IMPORTED = "already imported";
const IN_ANOTHER_PACK = "in another pack of this batch";
const ALREADY_IN_PACK = "already in the pack";
const SAME_ANSWER_IN_BATCH = "same answer as a more popular title in this batch";
const NOT_OUT_YET = "not out yet";

/** Why a source or an answer is taken: the reason, and what took it. */
type TakenBy = { reason: string; detail?: string };

export async function buildStep(packs: Pack[], { threshold, limit, out, db }: BuildOptions & { out?: string; db: Database }): Promise<void> {
  const createdAt = new Date();
  const dir = resolve(out ?? defaultBatchDir(packs, createdAt));
  const input = await loadBuildInput(packs, threshold, db);
  const batch = buildBatch(basename(dir), createdAt, input, { threshold, limit });
  printPackCounts(batch, input.inD1);
  await writeBatch(dir, batch);
  console.log(`\n${thresholdsTable(batch.packs)}\n\nBatch: ${dir} (review.md, batch.csv, batch.json)`);
}

function defaultBatchDir(packs: readonly Pack[], createdAt: Date): string {
  const day = createdAt.toISOString().slice(0, "yyyy-mm-dd".length);
  return join(BATCHES_DIR, `${day}-${packs.map((p) => p.id).join("-")}`);
}

async function loadBuildInput(packs: readonly Pack[], threshold: number | undefined, db: Database): Promise<BuildInput> {
  announceReads(db);
  const query = createWikidataClient();
  const packItems: PackItems[] = [];
  for (const pack of packs) packItems.push({ pack, cached: await loadPack(pack, query, { floor: Math.min(FLOOR, threshold ?? pack.threshold) }) });
  return { packs: packItems, inD1: indexPuzzlesInD1(await readPuzzles(db)) };
}

function printPackCounts(batch: Batch, inD1: PuzzlesInD1): void {
  for (const pack of Object.keys(batch.packs)) {
    const puzzles = countOfPack(batch.puzzles, pack);
    const rejects = countOfPack(batch.rejects, pack);
    const refreshed = countOfPack(batch.refresh, pack);
    console.log(`${pack}: ${inD1.inPack(pack).length} in D1 (${refreshed} matched, popularity refreshed); ${puzzles} new in batch, ${rejects} rejected`);
  }
}

/** A batch from each pack's cached items and what D1 has. Pure: the same input gives the same batch. */
export function buildBatch(name: string, createdAt: Date, { packs, inD1 }: BuildInput, { threshold, limit }: BuildOptions = {}): Batch {
  const thisYear = createdAt.getUTCFullYear();
  const sourcesInBatch = new Map<string, string>();
  const built = packs.map(({ pack, cached }) => {
    const packBuilt = buildPack(pack, cached, { inD1, sourcesInBatch }, { threshold: threshold ?? pack.threshold, limit, thisYear });
    for (const puzzle of packBuilt.puzzles) sourcesInBatch.set(puzzle.source, pack.id);
    return packBuilt;
  });
  return {
    name,
    createdAt: createdAt.toISOString(),
    packs: Object.fromEntries(built.map((b) => [b.pack, b.summary])),
    puzzles: built.flatMap((b) => b.puzzles),
    rejects: built.flatMap((b) => b.rejects),
    refresh: built.flatMap((b) => b.refresh),
  };
}

/** What is taken already: the puzzles D1 has, and the sources earlier packs of this batch took (→ which pack). */
type Taken = { inD1: PuzzlesInD1; sourcesInBatch: ReadonlyMap<string, string> };
/** What is taken for one pack: also the answers of its puzzles so far (→ the source that has it). */
type TakenForPack = Taken & { answersInBatch: ReadonlyMap<string, string> };
type PackBuilt = { pack: string; summary: PackSummary; puzzles: Puzzle[]; rejects: Reject[]; refresh: Refresh[] };
type BuildLimits = { threshold: number; limit: number | undefined; thisYear: number };

/**
 * One pass over the pack's items, from its lowest reported threshold: an item's fate depends only on more popular
 * items, so the counts at each threshold and the batch's own cut come from the same decisions.
 */
function buildPack(pack: Pack, cached: CachedPack, taken: Taken, { threshold, limit, thisYear }: BuildLimits): PackBuilt {
  const reported = reportedThresholds(pack, threshold);
  const decisions = decideItems(pack, cached.items, taken, { from: reported[0]!, thisYear });
  const { puzzles, rejects } = cutDecisions(pack, decisions, threshold, limit ?? Infinity);
  const available = Object.fromEntries(reported.map((t) => [t, countPuzzlesFrom(decisions, t)]));
  const summary: PackSummary = { threshold, limit: limit ?? null, available, fetched: cached.items.length, fetchedAt: cached.fetchedAt };
  return { pack: pack.id, summary, puzzles, rejects, refresh: popularityRefresh(pack, cached.items, taken.inD1.inPack(pack.id)) };
}

/** The thresholds the review reports counts at, lowest first: the pack's own and the batch's. */
function reportedThresholds(pack: Pack, threshold: number): number[] {
  return [...new Set([...pack.thresholds, threshold])].sort((a, b) => a - b);
}

type Decision = { item: RawItem; puzzle: Result<Puzzle> };

/** Each item with at least `from` sitelinks, most popular first, made into a puzzle or rejected with why. */
function decideItems(pack: Pack, items: readonly RawItem[], taken: Taken, { from, thisYear }: { from: number; thisYear: number }): Decision[] {
  const answersInBatch = new Map<string, string>();
  const decisions: Decision[] = [];
  for (const item of items.filter((i) => i.sitelinks >= from).sort(byPopularity)) {
    const puzzle = makePuzzle(pack, item, { ...taken, answersInBatch }, thisYear);
    if (puzzle.ok) answersInBatch.set(phraseKey(puzzle.value.answer), puzzle.value.source);
    decisions.push({ item, puzzle });
  }
  return decisions;
}

/** The batch's puzzles at `threshold`, stopping at `limit` puzzles, and the items rejected up to there. */
function cutDecisions(pack: Pack, decisions: readonly Decision[], threshold: number, limit: number): { puzzles: Puzzle[]; rejects: Reject[] } {
  const puzzles: Puzzle[] = [];
  const rejects: Reject[] = [];
  for (const { item, puzzle } of decisions.filter((d) => d.item.sitelinks >= threshold)) {
    if (puzzles.length >= limit) break;
    if (puzzle.ok) puzzles.push(puzzle.value);
    else rejects.push({ pack: pack.id, source: sourceOf(item.qid), label: item.label, sitelinks: item.sitelinks, reason: puzzle.reason, detail: puzzle.detail ?? null });
  }
  return { puzzles, rejects };
}

const countPuzzlesFrom = (decisions: readonly Decision[], threshold: number) => decisions.filter((d) => d.puzzle.ok && d.item.sitelinks >= threshold).length;

function makePuzzle(pack: Pack, item: RawItem, taken: TakenForPack, thisYear: number): Result<Puzzle> {
  const source = sourceOf(item.qid);
  const sourceTakenBy = sourceTakenReason(source, taken);
  if (sourceTakenBy) return { ok: false, ...sourceTakenBy };
  if (item.year && item.year > thisYear) return { ok: false, reason: NOT_OUT_YET };
  const answer = normaliseTitle(item.label);
  if (!answer.ok) return answer;
  const answerTakenBy = answerTakenReason(pack, answer.value, taken);
  if (answerTakenBy) return { ok: false, ...answerTakenBy };
  const hint = makeHint(pack, item, answer.value);
  if (!hint.ok) return hint;
  const about = makeAbout(item, answer.value, hint.value, pack.id);
  return { ok: true, value: { pack: pack.id, answer: answer.value, hint: hint.value, about, aliases: [], source, sitelinks: item.sitelinks, year: item.year } };
}

function sourceTakenReason(source: string, taken: Taken): TakenBy | undefined {
  if (taken.inD1.findBySource(source)) return { reason: ALREADY_IMPORTED };
  const pack = taken.sourcesInBatch.get(source);
  return pack ? { reason: IN_ANOTHER_PACK, detail: pack } : undefined;
}

function answerTakenReason(pack: Pack, answer: string, taken: TakenForPack): TakenBy | undefined {
  const inD1 = taken.inD1.findByAnswer(pack.id, answer);
  if (inD1) return { reason: ALREADY_IN_PACK, detail: inD1.id };
  const source = taken.answersInBatch.get(phraseKey(answer));
  return source ? { reason: SAME_ANSWER_IN_BATCH, detail: source } : undefined;
}

/**
 * The popularity (sitelinks) of the pack's puzzles D1 has, from the cached items: matched by source, else (a puzzle
 * written by hand has none) by answer or alias, the most popular item first. A puzzle with no match keeps the
 * popularity it has (1000000 for the hand-written ones, which keeps them playable).
 */
export function popularityRefresh(pack: Pack, items: readonly RawItem[], inPack: readonly PuzzleInD1[]): Refresh[] {
  const bySource = new Map<string, RawItem>();
  const byAnswer = new Map<string, RawItem>();
  for (const item of [...items].sort(byPopularity)) {
    bySource.set(sourceOf(item.qid), item);
    const answer = normaliseTitle(item.label);
    if (answer.ok && !byAnswer.has(phraseKey(answer.value))) byAnswer.set(phraseKey(answer.value), item);
  }
  return inPack.flatMap((puzzle) => {
    const item = puzzle.source ? bySource.get(puzzle.source) : findFirst(answerKeys(puzzle.answer, puzzle.aliases), byAnswer);
    return item ? [{ pack: pack.id, id: puzzle.id, source: sourceOf(item.qid), sitelinks: item.sitelinks }] : [];
  });
}

function findFirst(keys: readonly string[], byKey: ReadonlyMap<string, RawItem>): RawItem | undefined {
  for (const key of keys) {
    const item = byKey.get(key);
    if (item) return item;
  }
  return undefined;
}
