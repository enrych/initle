// Packs and puzzles live in D1 and are edited in the D1 console. Nothing loads the catalogue: every read is an indexed
// query (queries.ts). An isolate caches only small things, for CACHE_MS (a console edit shows within that): the packs
// list and single puzzles by id.
// Puzzles are checked when written (the CHECKs and triggers of the migrations; the import pipeline). One that fails
// the core checks when read (a console edit) is skipped by every pick, with an error logged; a puzzle already in play
// (a Solo puzzle being played, a scheduled Daily) is still served.
import { type Puzzle, MINUTE_MS, type PackSummary, type PuzzleProblem, chunk, parseJson, puzzleProblem, puzzleProblemText } from "@initle/core";
import { database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { CATALOGUE, IN_MAX, type PuzzleRow } from "./queries";

export type Pack = {
  id: string;
  name: string;
  category: string;
  description: string;
  /** Playable titles in the pack, the ones at its bar (packs.puzzle_count). */
  count: number;
  /** Its highest number given (packs.next_seq - 1): numbers run 1..maxSeq, with gaps (deleted, or dropped below the bar). */
  maxSeq: number;
};

export type { PuzzleRow };
/** A puzzle as read, with its number (null: below its pack's bar), and why it can't be played (null: it can). */
export type CheckedPuzzle = { item: Puzzle; seq: number | null; problem: string | null };

/** How long an isolate keeps what it read: a console edit shows within this long. */
export const CACHE_MS = 5 * MINUTE_MS;
/** Single puzzles kept per isolate (least recently used go first). */
export const PUZZLE_CACHE_SIZE = 2_000;
const PACKS_KEY = "packs";

const packsCache = new TtlCache<typeof PACKS_KEY, Pack[]>({ ttlMs: CACHE_MS, maxEntries: 1 });
const puzzleCache = new TtlCache<string, CheckedPuzzle>({ ttlMs: CACHE_MS, maxEntries: PUZZLE_CACHE_SIZE });

/** Forget what this isolate cached of the catalogue, so the next read is D1's. */
export function forgetCatalogue(): void {
  packsCache.clear();
  puzzleCache.clear();
}

/** The packs in picker order. `reload`: read now (the scheduled job). D1 down: the copy in memory, if any. */
export async function getPacks(db: D1Database, { reload = false } = {}): Promise<Pack[]> {
  try {
    return await packsCache.getOrLoad(PACKS_KEY, () => readPacks(db), { reload });
  } catch (e) {
    const stale = packsCache.getStale(PACKS_KEY);
    if (!stale) throw e;
    console.error("Reading the packs failed; serving the copy in memory", e);
    return stale;
  }
}

const readPacks = (db: D1Database): Promise<Pack[]> => CATALOGUE.packs(database(db));

export const packName = (packs: Pack[], id: string) => packs.find((p) => p.id === id)?.name ?? id;

/**
 * /api/packs, what every picker offers: the packs with playable titles, with their counts. A pack with none (new, before
 * its import) is left out.
 */
export function packSummaries(packs: Pack[]): PackSummary[] {
  return packs.filter((p) => p.count > 0).map((p) => ({ id: p.id, name: p.name, category: p.category, description: p.description, count: p.count }));
}

const problemText = (problem: PuzzleProblem | null) => (problem ? puzzleProblemText(problem) : null);

/** A row as a checked puzzle, remembered by id. */
export function checkPuzzle(r: PuzzleRow): CheckedPuzzle {
  const aliases = parseJson(r.aliases);
  const aliasesOk = Array.isArray(aliases) && aliases.every((a) => typeof a === "string" && a.trim() !== "");
  const item: Puzzle = { id: r.id, pack: r.pack_id, text: r.answer, hint: r.hint, aliases: aliasesOk ? (aliases as string[]) : [], ...(r.about ? { about: r.about } : {}) };
  const problem = aliasesOk ? problemText(puzzleProblem(item.text, item.hint)) : "aliases must be a JSON list of answers";
  const checked = { item, seq: r.seq, problem };
  puzzleCache.set(item.id, checked);
  return checked;
}

/** May a pick use it? One that fails the checks is skipped, and logged (an edit in the console broke it). */
export function isPlayable(r: CheckedPuzzle): boolean {
  if (r.problem) console.error(`Puzzle ${r.item.id} skipped: ${r.problem}`);
  return !r.problem;
}

/** A puzzle by id (Solo progress names it), checked or not: one already in play still finishes. Null: no such puzzle. */
export async function getPuzzle(db: D1Database, id: string): Promise<Puzzle | null> {
  const cached = puzzleCache.get(id);
  if (cached) return cached.item;
  const [row] = await CATALOGUE.byId(database(db), id);
  return row ? checkPuzzle(row).item : null;
}

/** These puzzles by id (missing ones left out), checked or not. */
export async function getPuzzles(db: D1Database, ids: readonly string[]): Promise<Puzzle[]> {
  const orm = database(db);
  const [first, ...rest] = chunk(ids, IN_MAX).map((part) => CATALOGUE.byIds(orm, part));
  if (!first) return [];
  return (await orm.batch([first, ...rest])).flatMap((rows) => rows.map((row) => checkPuzzle(row).item));
}

/** The puzzles at these numbers of each pack (gaps left out), in one trip. */
export const puzzlesAtNumbers = (db: D1Database, numbersByPack: Map<string, number[]>) => readByNumbers(db, numbersByPack, CATALOGUE.bySeqs);

/** The puzzles at these numbers of each pack that are not yet a Daily, in one trip. */
export const unusedPuzzlesAtNumbers = (db: D1Database, numbersByPack: Map<string, number[]>) => readByNumbers(db, numbersByPack, CATALOGUE.unusedBySeqs);

async function readByNumbers(db: D1Database, numbersByPack: Map<string, number[]>, query: typeof CATALOGUE.bySeqs): Promise<CheckedPuzzle[]> {
  const orm = database(db);
  const [first, ...rest] = [...numbersByPack].flatMap(([pack, seqs]) => chunk(seqs, IN_MAX).map((part) => query(orm, pack, part)));
  if (!first) return [];
  return (await orm.batch([first, ...rest])).flatMap((rows) => rows.map(checkPuzzle));
}
