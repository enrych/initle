// Solo (endless): stateless like an archive Daily. The client keeps its own (signed) progress; the answer never
// leaves the server until the puzzle is solved or given up.
import { CONFIG, type Item, PACKS, type PackSummary, SoloGiveUpBody, SoloGuessBody, SoloNextBody, buildBoard, cleanText, evaluateGuess, readProgress, signProgress, wordTokens } from "@initle/core";
import { Hono } from "hono";
import { type AppEnv, ctxOf, error, json, progressSecret, readJson, visit } from "../http";
import type { Player } from "../social";
import { limit } from "../limits";

function builtInSummaries(): PackSummary[] {
  return Object.values(PACKS).map((p) => ({ id: p.id, name: p.name, label: p.label, region: p.region, description: p.description, count: p.items.length }));
}

function findItem(id: string): Item | null {
  const dash = id.lastIndexOf("-");
  if (dash <= 0) return null;
  return PACKS[id.slice(0, dash)]?.items.find((i) => i.id === id) ?? null;
}

async function soloNext(env: Env, req: Request, ctx: ExecutionContext, known?: Player | null): Promise<Response> {
  const parsed = SoloNextBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Pick at least one pack.");
  const { packs, exclude } = parsed.data;
  const pool = packs.filter((p) => PACKS[p]).flatMap((p) => PACKS[p]!.items);
  if (pool.length === 0) return error(400, "Those packs have no puzzles.");
  const seen = new Set(exclude);
  const fresh = pool.filter((i) => !seen.has(i.id));
  // Everything seen? Start the cycle again rather than running dry.
  const from = fresh.length > 0 ? fresh : pool;
  const item = from[crypto.getRandomValues(new Uint32Array(1))[0]! % from.length]!;
  visit(env, ctx, req, [], known);
  return json({
    id: item.id,
    pack: PACKS[item.pack]?.name ?? item.pack,
    wordCount: wordTokens(item.text).length,
    stages: CONFIG.STAGES,
    board: buildBoard(item.text, 0, new Set(), false),
    remaining: fresh.length - 1,
    cycled: fresh.length === 0,
  });
}

async function soloGuess(env: Env, req: Request, ctx: ExecutionContext, known?: Player | null): Promise<Response> {
  const secret = progressSecret(env, "Solo");
  if (secret instanceof Response) return secret;
  const parsed = SoloGuessBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad guess.");
  const { id, guess, reveal } = parsed.data;
  if (!reveal && !guess) return error(400, "Type a guess.");
  const item = findItem(id);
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
    ...(done ? { answer: item.text } : { progress: await signProgress(secret, puzzle, { stage: next, locked: nowLocked }) }),
  });
}

async function soloGiveUp(env: Env, req: Request): Promise<Response> {
  const secret = progressSecret(env, "Solo");
  if (secret instanceof Response) return secret;
  const parsed = SoloGiveUpBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad request.");
  const item = findItem(parsed.data.id);
  if (!item) return error(404, "Puzzle not found.");
  // The answer is out anyway; the token only decides which words show as found.
  const { locked } = await readProgress(secret, `solo:${item.id}`, parsed.data.progress, wordTokens(item.text).length);
  return json({ answer: item.text, hint: item.hint, board: buildBoard(item.text, CONFIG.STAGES - 1, new Set(locked), true) });
}

export const solo = new Hono<AppEnv>()
  .get("/api/packs", () => json({ packs: builtInSummaries() }))
  .post("/api/solo/next", limit("solo"), (c) => soloNext(c.env, c.req.raw, ctxOf(c), c.var.player))
  .post("/api/solo/guess", limit("solo"), (c) => soloGuess(c.env, c.req.raw, ctxOf(c), c.var.player))
  .post("/api/solo/giveup", limit("solo"), (c) => soloGiveUp(c.env, c.req.raw));
