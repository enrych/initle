// Step 2, build: each pack's cached items → new puzzles, most popular first, and every item left out with why.
// Writes a batch for review; nothing is published.
import { basename, join, resolve } from "node:path";
import { phraseKey } from "@initle/core";
import { BATCHES_DIR, thresholdsTable, writeBatch, type Batch, type Puzzle, type Refresh, type Reject } from "./batch";
import { announceReads, readExisting, type Database, type Existing } from "./d1";
import { byPopularity, loadPack, type CachedPack, type RawItem } from "./fetch";
import type { Pack } from "./packs";
import { makeAbout, makeHint, normaliseTitle, type Result } from "./puzzle";

type BuildOptions = { threshold?: number; limit?: number };
type PackInput = { pack: Pack; cached: CachedPack; existing: Existing[] };

export async function buildStep(packs: Pack[], { threshold, limit, out, db }: BuildOptions & { out?: string; db: Database }): Promise<void> {
  const createdAt = new Date();
  const dir = resolve(out ?? join(BATCHES_DIR, `${createdAt.toISOString().slice(0, 10)}-${packs.map((p) => p.id).join("-")}`));
  announceReads(db);
  const inputs: PackInput[] = [];
  for (const pack of packs) {
    const cached = await loadPack(pack, { floor: Math.min(pack.floor, threshold ?? pack.threshold) });
    inputs.push({ pack, cached, existing: readExisting(pack.id, db) });
  }
  const batch = buildBatch(basename(dir), createdAt, inputs, { threshold, limit });
  for (const { pack, existing } of inputs) {
    const puzzles = batch.puzzles.filter((p) => p.pack === pack.id).length;
    const rejects = batch.rejects.filter((r) => r.pack === pack.id).length;
    const refreshed = batch.refresh.filter((r) => r.pack === pack.id).length;
    console.log(`${pack.id}: ${existing.length} in D1 (${refreshed} matched, popularity refreshed); ${puzzles} new in batch, ${rejects} rejected`);
  }
  await writeBatch(dir, batch);
  console.log(`\n${thresholdsTable(batch.packs)}\n\nBatch: ${dir} (review.md, batch.csv, batch.json)`);
}

/** A batch from each pack's cached items and what D1 has. Pure: the same input gives the same batch. */
export function buildBatch(name: string, createdAt: Date, inputs: PackInput[], { threshold, limit }: BuildOptions = {}): Batch {
  const batch: Batch = { name, createdAt: createdAt.toISOString(), packs: {}, puzzles: [], rejects: [], refresh: [] };
  const thisYear = createdAt.getUTCFullYear();
  for (const { pack, cached, existing } of inputs) {
    const packThreshold = threshold ?? pack.threshold;
    const { puzzles, rejects } = buildPack(pack, cached.items, existing, { threshold: packThreshold, limit, thisYear });
    const available: Record<string, number> = {};
    for (const t of [...new Set([...pack.thresholds, packThreshold])].sort((a, b) => a - b)) {
      available[t] = buildPack(pack, cached.items, existing, { threshold: t, thisYear }).puzzles.length;
    }
    batch.packs[pack.id] = { threshold: packThreshold, limit: limit ?? null, available, fetched: cached.items.length, fetchedAt: cached.fetchedAt };
    batch.puzzles.push(...puzzles);
    batch.rejects.push(...rejects);
    batch.refresh.push(...popularityRefresh(pack, cached.items, existing));
  }
  return batch;
}

/**
 * The popularity (sitelinks) of the puzzles D1 has, from the cached items: matched by source, else (a puzzle written
 * by hand has none) by answer or alias in the pack, the most popular item first. A puzzle with no match keeps the
 * popularity it has (1000000 for the ones before #144, which keeps them playable).
 */
export function popularityRefresh(pack: Pack, items: readonly RawItem[], existing: readonly Existing[]): Refresh[] {
  const bySource = new Map<string, RawItem>();
  const byAnswer = new Map<string, RawItem>();
  for (const item of [...items].sort(byPopularity)) {
    bySource.set(sourceOf(item), item);
    const answer = normaliseTitle(item.label);
    if (answer.ok && !byAnswer.has(phraseKey(answer.value))) byAnswer.set(phraseKey(answer.value), item);
  }
  return existing.flatMap((e) => {
    const item = e.source ? bySource.get(e.source) : answerKeys(e.answer, e.aliases).map((key) => byAnswer.get(key)).find(Boolean);
    return item ? [{ pack: pack.id, id: e.id, source: sourceOf(item), sitelinks: item.sitelinks }] : [];
  });
}

/** The pack's new puzzles from items with at least `threshold` sitelinks, most popular first, stopping at `limit`. */
export function buildPack(
  pack: Pack,
  items: readonly RawItem[],
  existing: readonly Existing[],
  { threshold = pack.threshold, limit = Infinity, thisYear = new Date().getUTCFullYear() } = {},
): { puzzles: Puzzle[]; rejects: Reject[] } {
  const taken: Taken = { sources: new Set(), answers: new Map() };
  for (const e of existing) {
    if (e.source) taken.sources.add(e.source);
    for (const key of answerKeys(e.answer, e.aliases)) taken.answers.set(key, `already in the pack (${e.id})`);
  }
  const puzzles: Puzzle[] = [];
  const rejects: Reject[] = [];
  for (const item of items.filter((i) => i.sitelinks >= threshold).sort(byPopularity)) {
    if (puzzles.length >= limit) break;
    const puzzle = makePuzzle(pack, item, taken, thisYear);
    if (!puzzle.ok) {
      rejects.push({ pack: pack.id, source: sourceOf(item), label: item.label, sitelinks: item.sitelinks, reason: puzzle.reason });
      continue;
    }
    taken.sources.add(puzzle.value.source);
    taken.answers.set(phraseKey(puzzle.value.answer), `same answer as ${puzzle.value.source} (more popular) in this batch`);
    puzzles.push(puzzle.value);
  }
  return { puzzles, rejects };
}

/** What the pack (and the batch so far) has: sources, and answer keys with why they're taken. */
type Taken = { sources: Set<string>; answers: Map<string, string> };

function makePuzzle(pack: Pack, item: RawItem, taken: Taken, thisYear: number): Result<Puzzle> {
  const source = sourceOf(item);
  if (taken.sources.has(source)) return { ok: false, reason: "already imported" };
  if (item.year && item.year > thisYear) return { ok: false, reason: "not out yet" };
  const answer = normaliseTitle(item.label);
  if (!answer.ok) return answer;
  const takenBy = taken.answers.get(phraseKey(answer.value));
  if (takenBy) return { ok: false, reason: takenBy };
  const hint = makeHint(pack, item, answer.value);
  if (!hint.ok) return hint;
  const about = makeAbout(item, answer.value, hint.value, pack.id);
  return { ok: true, value: { pack: pack.id, answer: answer.value, hint: hint.value, about, aliases: [], source, sitelinks: item.sitelinks, year: item.year } };
}

const sourceOf = (item: RawItem) => `wikidata:${item.qid}`;

/** Every key an answer is known by: its own and its aliases'. */
export const answerKeys = (answer: string, aliases: readonly string[]) => [answer, ...aliases].map(phraseKey);
