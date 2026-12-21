// Solo (endless). Which puzzle comes next is kept by the server per player and pack (progress.ts); a puzzle's own
// progress is stateless like an archive Daily: the client keeps it (signed). The answer never leaves the server until
// the puzzle is solved or given up.
import { CONFIG, type Item, SoloGiveUpBody, SoloGuessBody, SoloNextBody, cleanText, evaluateGuess, readProgress, sha256Hex, signProgress, wordTokens } from "@initle/core";
import { pickWeighted, randomPuzzles } from "../catalogue/draw";
import { type Pack, getPacks, getPuzzle, isPlayable, packName, puzzlesAtNumbers } from "../catalogue/puzzles";
import { z } from "zod";
import { HttpError } from "../platform/errors";
import { parseBody } from "../platform/request";
import { writesPaused } from "../platform/maintenance";
import { requireProgressSecret } from "../platform/progress-secret";
import { LAST_STAGE, boardAt, clueAt, ended, freshBoard } from "../play/puzzle-view";
import type { Player } from "../players/player";
import { type SoloPlayerRef, SoloWalk, loadPlaces, savePlaces, soloKey, soloSeq } from "./progress";

/** Older clients also send `exclude` (the ids they had seen): read and ignored, the server keeps the place now. */
const NextRequest = SoloNextBody.extend({ exclude: z.unknown().optional() }).strict();
/** Positions a pick looks up per trip: the next one, plus room for gaps left by deleted puzzles. */
const SOLO_BATCH = 16;
/** Packs tried per pick before giving up (twice through a new cycle means nothing playable is left). */
const MAX_TRIES = 8;

export type SoloPick = { item: Item; remaining: number; cycled: boolean };
/** Whose Solo, with the server's secret that keys their shuffles. */
export type SoloPlayer = SoloPlayerRef & { secret: string };

/** POST /api/solo/next: the next puzzle for this player (or a random one for a guest), without its answer. */
export async function nextSolo(env: Env, req: { token: string | null; known?: Player | null }, rawBody: unknown) {
  const { packs } = parseBody(NextRequest, rawBody, { other: "Pick at least one pack." });
  const pick = await soloNext(env.DB, await soloPlayer(env, req.token, req.known), packs);
  if (!pick) throw new HttpError(400, "Those packs have no puzzles.");
  const { item, remaining, cycled } = pick;
  return {
    id: item.id,
    pack: packName(await getPacks(env.DB), item.pack),
    wordCount: wordTokens(item.text).length,
    stages: CONFIG.STAGES,
    board: freshBoard(item),
    remaining,
    cycled,
  };
}

/**
 * Whose place to keep: `known`, the player the rate limit looked up (null: none; undefined when it knew the token's
 * account from its cache), else the token's. Nobody's while writes are paused, or without PROGRESS_SECRET (which keys
 * the shuffles): a random puzzle then.
 */
async function soloPlayer(env: Env, token: string | null, known?: Player | null): Promise<SoloPlayer | null> {
  const secret = env.PROGRESS_SECRET;
  if (!secret || writesPaused(env) || known === null) return null;
  if (known) return { playerId: known.id, secret };
  return token ? { tokenHash: await sha256Hex(token), secret } : null;
}

/**
 * The player's next Solo puzzle from these packs. The pack is drawn weighed by the positions it has left. Three trips:
 * the places, the next puzzle (one indexed lookup), the new place. `remaining`: the chosen packs' puzzles not yet
 * served this cycle. Without a player: a random puzzle, nothing kept. Null: these packs have no puzzles.
 */
export async function soloNext(db: D1Database, who: SoloPlayer | null, packIds: readonly string[]): Promise<SoloPick | null> {
  const packs = (await getPacks(db)).filter((p) => packIds.includes(p.id) && p.count > 0);
  if (packs.length === 0) return null;
  const saved = who ? await loadPlaces(db, who, packs.map((p) => p.id)) : null;
  if (!who || !saved) return randomSoloPick(db, packs);
  const walk = new SoloWalk(packs, saved.places);
  const item = await walkToNextPuzzle(db, { secret: who.secret, playerId: saved.playerId }, packs, walk);
  await savePlaces(db, saved.playerId, walk.changedPlaces());
  return item ? { item, remaining: walk.remaining(), cycled: walk.cycled } : null;
}

async function randomSoloPick(db: D1Database, packs: Pack[]): Promise<SoloPick | null> {
  const item = (await randomPuzzles(db, packs.map((p) => p.id), 1))?.items[0];
  return item ? { item, remaining: packs.reduce((n, p) => n + p.count, 0) - 1, cycled: false } : null;
}

type Shuffler = { secret: string; playerId: number };

/** Walk the packs' shuffles to the next playable puzzle; every chosen pack played through starts a new cycle (once). */
async function walkToNextPuzzle(db: D1Database, shuffler: Shuffler, packs: Pack[], walk: SoloWalk): Promise<Item | null> {
  for (let tries = 0; tries < MAX_TRIES; tries++) {
    const pack = pickWeighted(packs, (p) => walk.positionsLeft(p));
    if (!pack) {
      if (walk.cycled) return null;
      walk.startNewCycle();
      continue;
    }
    const item = await nextInPack(db, shuffler, pack, walk);
    if (item) return item;
  }
  return null;
}

/** The next playable puzzle of one pack's shuffle within SOLO_BATCH positions, moving its place past what it skipped. */
async function nextInPack(db: D1Database, shuffler: Shuffler, pack: Pack, walk: SoloWalk): Promise<Item | null> {
  const place = walk.placeOf(pack);
  const key = await soloKey(shuffler.secret, shuffler.playerId, pack.id, place.cycle);
  const positions = walk.nextPositions(pack, SOLO_BATCH);
  const seqs = positions.map((at) => soloSeq(key, place, at));
  const found = new Map((await puzzlesAtNumbers(db, new Map([[pack.id, seqs]]))).map((r) => [r.seq, r]));
  for (const [k, at] of positions.entries()) {
    const r = found.get(seqs[k]!);
    const served = r !== undefined && isPlayable(r);
    walk.passPosition(pack, at, served);
    if (served) return r.item;
  }
  return null;
}

/** POST /api/solo/guess: a guess (or a reveal) on signed progress. */
export async function guessSolo(env: Env, rawBody: unknown) {
  const secret = requireProgressSecret(env, "Solo");
  const body = parseBody(SoloGuessBody.strict(), rawBody, { other: "Bad guess." });
  const { id, guess, reveal } = body;
  if (!reveal && !guess) throw new HttpError(400, "Type a guess.");
  const item = await requirePuzzle(env.DB, id);
  const puzzle = progressPuzzle(id);
  const { stage, locked } = await readProgress(secret, puzzle, body.progress, wordTokens(item.text).length);
  const result = reveal ? { newlyLocked: [] as number[], solved: false } : evaluateGuess(item.text, item.aliases, cleanText(guess), locked);
  const nowLocked = [...locked, ...result.newlyLocked];
  const done = result.solved || stage >= LAST_STAGE;
  const next = result.solved ? stage : Math.min(stage + 1, LAST_STAGE);
  return {
    done,
    solved: result.solved,
    stage: next,
    newlyLocked: result.newlyLocked.length,
    locked: nowLocked,
    hint: clueAt(item, next, done),
    board: boardAt(item, next, nowLocked, done),
    ...(done ? ended(item) : { progress: await signProgress(secret, puzzle, { stage: next, locked: nowLocked }) }),
  };
}

/** POST /api/solo/giveup: the answer, with the words found shown as found. */
export async function giveUpSolo(env: Env, rawBody: unknown) {
  const secret = requireProgressSecret(env, "Solo");
  const body = parseBody(SoloGiveUpBody.strict(), rawBody, { other: "Bad request." });
  const item = await requirePuzzle(env.DB, body.id);
  // The answer is out anyway; the token only decides which words show as found.
  const { locked } = await readProgress(secret, progressPuzzle(item.id), body.progress, wordTokens(item.text).length);
  return { ...ended(item), hint: item.hint, board: boardAt(item, LAST_STAGE, locked, true) };
}

const progressPuzzle = (id: string) => `solo:${id}`;

/** A puzzle by id (Solo progress names it), playable or not: one taken out of play mid-puzzle still finishes. */
async function requirePuzzle(db: D1Database, id: string): Promise<Item> {
  const item = await getPuzzle(db, id);
  if (!item) throw new HttpError(404, "Puzzle not found.");
  return item;
}
