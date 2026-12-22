// Build: each pack's titles, from its source → new puzzles, most popular first, and every title left out with why. It
// writes a batch for review; nothing is published.
import { basename, join, resolve } from "node:path";
import { phraseKey } from "@initle/core";
import { countOfPack, type Batch, type PackSummary, type Puzzle, type Refresh, type Reject } from "./batch";
import { BATCHES_DIR, writeBatch } from "./batch-files";
import { announceReads, readPuzzles, type Database, type PuzzleInD1 } from "./d1";
import { adapterOf } from "./adapters";
import { answerKeys, findByKeys, indexPuzzlesInD1, type PuzzlesInD1 } from "./in-d1";
import type { Pack } from "./packs";
import { makeAbout, makeHint, normaliseTitle, type Result } from "./puzzle";
import { thresholdsTable } from "./review-markdown";
import "./sources";
import { byPopularity, keysOf, type LoadedTitles, type Title } from "./title";

type BuildOptions = { threshold?: number; limit?: number };
type PackTitles = { pack: Pack; loaded: LoadedTitles };
/** What a batch is built from: each pack's titles, and the puzzles D1 has. */
export type BuildInput = { packs: PackTitles[]; inD1: PuzzlesInD1 };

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
  const packTitles: PackTitles[] = [];
  for (const pack of packs) {
    const adapter = adapterOf(pack);
    packTitles.push({ pack, loaded: await adapter.load(pack, { floor: Math.min(adapter.floor, threshold ?? pack.threshold) }) });
  }
  return { packs: packTitles, inD1: indexPuzzlesInD1(await readPuzzles(db)) };
}

function printPackCounts(batch: Batch, inD1: PuzzlesInD1): void {
  for (const pack of Object.keys(batch.packs)) {
    const puzzles = countOfPack(batch.puzzles, pack);
    const rejects = countOfPack(batch.rejects, pack);
    const refreshed = countOfPack(batch.refresh, pack);
    console.log(`${pack}: ${inD1.inPack(pack).length} in D1 (${refreshed} matched, popularity refreshed); ${puzzles} new in batch, ${rejects} rejected`);
  }
}

/** A batch from each pack's titles and what D1 has. Pure: the same input gives the same batch. */
export function buildBatch(name: string, createdAt: Date, { packs, inD1 }: BuildInput, { threshold, limit }: BuildOptions = {}): Batch {
  const thisYear = createdAt.getUTCFullYear();
  const keysInBatch = new Map<string, string>();
  const built = packs.map(({ pack, loaded }) => {
    const packBuilt = buildPack(pack, loaded, { inD1, keysInBatch }, { threshold: threshold ?? pack.threshold, limit, thisYear });
    for (const puzzle of packBuilt.puzzles) for (const key of keysOf(puzzle)) keysInBatch.set(key, pack.id);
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

/** What is taken already: the puzzles D1 has, and the title keys earlier packs of this batch took (→ which pack). */
type Taken = { inD1: PuzzlesInD1; keysInBatch: ReadonlyMap<string, string> };
/** What is taken for one pack: also the answers of its puzzles so far (→ the source that has it). */
type TakenForPack = Taken & { answersInBatch: ReadonlyMap<string, string> };
type PackBuilt = { pack: string; summary: PackSummary; puzzles: Puzzle[]; rejects: Reject[]; refresh: Refresh[] };
type BuildLimits = { threshold: number; limit: number | undefined; thisYear: number };

/**
 * One pass over the pack's titles, from its lowest reported threshold: a title's fate depends only on more popular
 * titles, so the counts at each threshold and the batch's own cut come from the same decisions.
 */
function buildPack(pack: Pack, loaded: LoadedTitles, taken: Taken, { threshold, limit, thisYear }: BuildLimits): PackBuilt {
  const reported = reportedThresholds(pack, threshold);
  const decisions = decideTitles(pack, loaded.titles, taken, { from: reported[0]!, thisYear });
  const { puzzles, rejects } = cutDecisions(pack, decisions, threshold, limit ?? Infinity);
  const available = Object.fromEntries(reported.map((t) => [t, countPuzzlesFrom(decisions, t)]));
  const summary: PackSummary = { threshold, limit: limit ?? null, available, fetched: loaded.titles.length, fetchedAt: loaded.fetchedAt };
  return { pack: pack.id, summary, puzzles, rejects, refresh: popularityRefresh(pack, loaded.titles, taken.inD1.inPack(pack.id)) };
}

/** The thresholds the review reports counts at, lowest first: the pack's own and the batch's. */
function reportedThresholds(pack: Pack, threshold: number): number[] {
  return [...new Set([...pack.thresholds, threshold])].sort((a, b) => a - b);
}

type Decision = { title: Title; puzzle: Result<Puzzle> };

/** Each title at least `from` popular, most popular first, made into a puzzle or rejected with why. */
function decideTitles(pack: Pack, titles: readonly Title[], taken: Taken, { from, thisYear }: { from: number; thisYear: number }): Decision[] {
  const answersInBatch = new Map<string, string>();
  const decisions: Decision[] = [];
  for (const title of titles.filter((t) => t.popularity >= from).sort(byPopularity)) {
    const puzzle = makePuzzle(pack, title, { ...taken, answersInBatch }, thisYear);
    if (puzzle.ok) answersInBatch.set(phraseKey(puzzle.value.answer), keysOf(puzzle.value)[0]!);
    decisions.push({ title, puzzle });
  }
  return decisions;
}

/** The batch's puzzles at `threshold`, stopping at `limit` puzzles, and the titles rejected up to there. */
function cutDecisions(pack: Pack, decisions: readonly Decision[], threshold: number, limit: number): { puzzles: Puzzle[]; rejects: Reject[] } {
  const puzzles: Puzzle[] = [];
  const rejects: Reject[] = [];
  for (const { title, puzzle } of decisions.filter((d) => d.title.popularity >= threshold)) {
    if (puzzles.length >= limit) break;
    if (puzzle.ok) puzzles.push(puzzle.value);
    else rejects.push({ pack: pack.id, ...keysOfTitle(title), label: title.label, sitelinks: title.popularity, reason: puzzle.reason, detail: puzzle.detail ?? null });
  }
  return { puzzles, rejects };
}

const countPuzzlesFrom = (decisions: readonly Decision[], threshold: number) => decisions.filter((d) => d.puzzle.ok && d.title.popularity >= threshold).length;

function makePuzzle(pack: Pack, title: Title, taken: TakenForPack, thisYear: number): Result<Puzzle> {
  const keyTakenBy = keyTakenReason(title, taken);
  if (keyTakenBy) return { ok: false, ...keyTakenBy };
  if (title.year && title.year > thisYear) return { ok: false, reason: NOT_OUT_YET };
  const answer = normaliseTitle(title.label);
  if (!answer.ok) return answer;
  const answerTakenBy = answerTakenReason(pack, answer.value, taken);
  if (answerTakenBy) return { ok: false, ...answerTakenBy };
  const hint = makeHint(pack, title, answer.value);
  if (!hint.ok) return hint;
  const about = makeAbout(title.description, answer.value, hint.value);
  const { source, imdbId } = keysOfTitle(title);
  const puzzle: Puzzle = { pack: pack.id, answer: answer.value, hint: hint.value, about, aliases: [], source, ...(imdbId ? { imdbId } : {}), sitelinks: title.popularity, year: title.year };
  return { ok: true, value: puzzle };
}

/** The title's keys as a batch writes them: an IMDb id only when it has one. */
function keysOfTitle(title: Title): { source: string | null; imdbId?: string } {
  return title.imdbId ? { source: title.source, imdbId: title.imdbId } : { source: title.source };
}

function keyTakenReason(title: Title, taken: Taken): TakenBy | undefined {
  if (findByKeys(taken.inD1, title)) return { reason: ALREADY_IMPORTED };
  const pack = keysOf(title).map((key) => taken.keysInBatch.get(key)).find(Boolean);
  return pack ? { reason: IN_ANOTHER_PACK, detail: pack } : undefined;
}

function answerTakenReason(pack: Pack, answer: string, taken: TakenForPack): TakenBy | undefined {
  const inD1 = taken.inD1.findByAnswer(pack.id, answer);
  if (inD1) return { reason: ALREADY_IN_PACK, detail: inD1.id };
  const source = taken.answersInBatch.get(phraseKey(answer));
  return source ? { reason: SAME_ANSWER_IN_BATCH, detail: source } : undefined;
}

/**
 * The popularity of the pack's puzzles D1 has, from its titles. A puzzle is matched by its source or IMDb id; else by
 * answer or alias: one written by hand (no source) to the most popular title with it, one imported to the only title
 * with its answer and year (a source that doesn't know the item, as TMDB for some Wikidata films). A puzzle with no
 * match keeps the popularity it has (1000000 for the hand-written ones, which keeps them playable).
 */
export function popularityRefresh(pack: Pack, titles: readonly Title[], inPack: readonly PuzzleInD1[]): Refresh[] {
  const index = indexTitles(titles);
  return inPack.flatMap((puzzle) => {
    const title = puzzle.source || puzzle.imdbId ? (findTitleByKeys(index, puzzle) ?? findOnlyTitle(index, puzzle)) : findFirst(answerKeys(puzzle.answer, puzzle.aliases), index.byAnswer);
    return title ? [{ pack: pack.id, id: puzzle.id, sitelinks: title.popularity }] : [];
  });
}

type TitleIndex = { byKey: Map<string, Title>; byAnswer: Map<string, Title>; byAnswerAndYear: Map<string, Title[]> };

/** The titles by key, by answer (the most popular first) and by answer and year. */
function indexTitles(titles: readonly Title[]): TitleIndex {
  const index: TitleIndex = { byKey: new Map(), byAnswer: new Map(), byAnswerAndYear: new Map() };
  for (const title of [...titles].sort(byPopularity)) {
    for (const key of keysOf(title)) index.byKey.set(key, title);
    const answer = normaliseTitle(title.label);
    if (!answer.ok) continue;
    if (!index.byAnswer.has(phraseKey(answer.value))) index.byAnswer.set(phraseKey(answer.value), title);
    const withYear = answerAndYear(phraseKey(answer.value), title.year);
    index.byAnswerAndYear.set(withYear, [...(index.byAnswerAndYear.get(withYear) ?? []), title]);
  }
  return index;
}

function findTitleByKeys(index: TitleIndex, puzzle: PuzzleInD1): Title | undefined {
  return findFirst(keysOf(puzzle), index.byKey);
}

/** The one title with the puzzle's answer (or an alias) and year, the year its hint starts with; none if two have it. */
function findOnlyTitle(index: TitleIndex, puzzle: PuzzleInD1): Title | undefined {
  const year = yearOfHint(puzzle.hint);
  if (year === null) return undefined;
  const matches = new Set(answerKeys(puzzle.answer, puzzle.aliases).flatMap((key) => index.byAnswerAndYear.get(answerAndYear(key, year)) ?? []));
  return matches.size === 1 ? [...matches][0] : undefined;
}

const answerAndYear = (answerKey: string, year: number | null) => `${answerKey}|${year ?? ""}`;

/** "2001 Hindi film by Farhan Akhtar" → 2001. */
function yearOfHint(hint: string): number | null {
  const year = /^([0-9]{4}) /.exec(hint)?.[1];
  return year ? Number(year) : null;
}

function findFirst(keys: readonly string[], byKey: ReadonlyMap<string, Title>): Title | undefined {
  for (const key of keys) {
    const title = byKey.get(key);
    if (title) return title;
  }
  return undefined;
}
