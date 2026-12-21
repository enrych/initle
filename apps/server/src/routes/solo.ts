// Solo (endless). Which puzzle comes next is kept by the server per player and pack (content.ts soloNext, #103);
// a puzzle's own progress is stateless like an archive Daily: the client keeps it (signed). The answer never leaves
// the server until the puzzle is solved or given up.
import { CONFIG, type Item, SoloGiveUpBody, SoloGuessBody, SoloNextBody, buildBoard, cleanText, evaluateGuess, readProgress, signProgress, wordTokens, sha256Hex } from "@initle/core";
import { Hono } from "hono";
import { ended, getPacks, getPuzzle, packName, packSummaries, soloNext as nextPuzzle } from "../content";
import { type AppEnv, ctxOf, error, json, progressSecret, readJson, visit } from "../http";
import { writesPaused } from "../maintenance";
import { type Player, readToken } from "../social";
import { limit } from "../limits";

/** A puzzle by id (Solo progress names it), playable or not: one taken out of play mid-puzzle still finishes. */
const findItem = (env: Env, id: string): Promise<Item | null> => getPuzzle(env.DB, id);

async function soloNext(env: Env, req: Request, ctx: ExecutionContext, known?: Player | null): Promise<Response> {
  const parsed = SoloNextBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Pick at least one pack.");
  // The player's place is kept on the server; with writes paused (maintenance.ts) Solo plays on without keeping it.
  // `known`: the player `limit` looked up (null: none); undefined when it knew the token's account from its cache.
  // Without PROGRESS_SECRET (which keys the shuffles) the same: a random puzzle (guessing fails closed anyway).
  const token = readToken(req);
  const secret = env.PROGRESS_SECRET;
  const who =
    !secret || writesPaused(env) || known === null ? null : known ? { playerId: known.id, secret } : token ? { tokenHash: await sha256Hex(token), secret } : null;
  const pick = await nextPuzzle(env.DB, who, parsed.data.packs);
  if (!pick) return error(400, "Those packs have no puzzles.");
  const { item, remaining, cycled } = pick;
  visit(env, ctx, req, [], known);
  return json({
    id: item.id,
    pack: packName(await getPacks(env.DB), item.pack),
    wordCount: wordTokens(item.text).length,
    stages: CONFIG.STAGES,
    board: buildBoard(item.text, 0, new Set(), false),
    remaining,
    cycled,
  });
}

async function soloGuess(env: Env, req: Request, ctx: ExecutionContext, known?: Player | null): Promise<Response> {
  const secret = progressSecret(env, "Solo");
  if (secret instanceof Response) return secret;
  const parsed = SoloGuessBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad guess.");
  const { id, guess, reveal } = parsed.data;
  if (!reveal && !guess) return error(400, "Type a guess.");
  const item = await findItem(env, id);
  if (!item) return error(404, "Puzzle not found.");
  const puzzle = `solo:${id}`;
  const { stage, locked } = await readProgress(secret, puzzle, parsed.data.progress, wordTokens(item.text).length);
  const result = reveal ? { newlyLocked: [] as number[], solved: false } : evaluateGuess(item.text, item.aliases, cleanText(guess), locked);
  const nowLocked = [...locked, ...result.newlyLocked];
  visit(env, ctx, req, [], known);
  const done = result.solved || stage >= CONFIG.STAGES - 1;
  const next = result.solved ? stage : Math.min(stage + 1, CONFIG.STAGES - 1);
  return json({
    done,
    solved: result.solved,
    stage: next,
    newlyLocked: result.newlyLocked.length,
    locked: nowLocked,
    hint: done || next >= 2 ? item.hint : null,
    board: buildBoard(item.text, next, new Set(nowLocked), done),
    ...(done ? ended(item) : { progress: await signProgress(secret, puzzle, { stage: next, locked: nowLocked }) }),
  });
}

async function soloGiveUp(env: Env, req: Request, ctx: ExecutionContext): Promise<Response> {
  const secret = progressSecret(env, "Solo");
  if (secret instanceof Response) return secret;
  const parsed = SoloGiveUpBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad request.");
  const item = await findItem(env, parsed.data.id);
  if (!item) return error(404, "Puzzle not found.");
  // The answer is out anyway; the token only decides which words show as found.
  const { locked } = await readProgress(secret, `solo:${item.id}`, parsed.data.progress, wordTokens(item.text).length);
  return json({ ...ended(item), hint: item.hint, board: buildBoard(item.text, CONFIG.STAGES - 1, new Set(locked), true) });
}

export const solo = new Hono<AppEnv>()
  .get("/api/packs", async (c) => json({ packs: packSummaries(await getPacks(c.env.DB)) }))
  .post("/api/solo/next", limit("solo"), (c) => soloNext(c.env, c.req.raw, ctxOf(c), c.var.player))
  .post("/api/solo/guess", limit("solo"), (c) => soloGuess(c.env, c.req.raw, ctxOf(c), c.var.player))
  .post("/api/solo/giveup", limit("solo"), (c) => soloGiveUp(c.env, c.req.raw, ctxOf(c)));
