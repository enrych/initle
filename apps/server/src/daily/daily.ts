// Today's Daily is kept by the server per account: one game per account per Daily, on every device. Archive days
// and guests without an account are stateless: the browser keeps its progress, but only as a token the server signed
// (core progress.ts).
import { CONFIG, DailyGuessBody, type Puzzle, LAST_STAGE, dayDate, isLastStage, ownerTag, readProgress, signProgress, wordTokens, type DailyGuessResult, type DailyPuzzle, type DailyRecord } from "@initle/core";
import { HttpError } from "../platform/errors";
import { requireProgressSecret } from "../platform/progress-secret";
import { parseBody } from "../platform/request";
import { boardAt, clueAt, ended, freshBoard } from "../play/puzzle-view";
import { findPlayer } from "../players/player-repo";
import { rememberZone } from "../players/players";
import { type Player, readToken } from "../players/player";
import { type DailyGame, FRESH_GAME, playGuess, stageOf } from "./game";
import { readGame, saveGuess } from "./results-repo";
import { dailyPuzzle } from "./schedule";
import { readDailyRecord } from "./record";
import { getDailyStatsOrNull } from "./stats";
import { type TodaysGame, todaysGameOf, todaysPlayer } from "./todays-player";

/** A Daily request: who asks, on which of their days, and what was already read for them. */
export type DailyRequest = {
  req: Request;
  ctx: ExecutionContext;
  /** The player's today. */
  today: number;
  /** The player already looked up for this request (null: none); undefined when not looked up. */
  known?: Player | null;
  todaysGame?: TodaysGame;
};

/** The owner a guest's progress tokens of today name. */
const GUEST_OWNER = "guest";

/**
 * What a progress token is for. Today's tokens also name whose game they are (an account's opaque owner tag, core
 * ownerTag, or "guest" on the stateless path), so one account's token can't be moved onto another account's game.
 * Unnamed `daily:<day>` tokens are archive days.
 */
const progressPuzzle = (day: number, owner?: string) => (owner ? `daily:${day}:${owner}` : `daily:${day}`);

/** GET /api/daily: the Daily of `day`, and the account's game of it when it is today's. */
export async function openDaily(env: Env, request: DailyRequest, day: number): Promise<DailyPuzzle> {
  const { item, packName } = await dailyPuzzle(env.DB, dayDate(day));
  const puzzle = { day, date: dayDate(day), today: request.today, pack: packName, stages: CONFIG.STAGES, wordCount: wordTokens(item.text).length, board: freshBoard(item) };
  // Today's game of this account, whichever device played it: null before its first guess. Absent for a guest
  // (no account) and on archive days: the page then keeps its own progress.
  const player = await todaysPlayer(env, request.req, day, request.today, request.known);
  rememberZone(env, request.ctx, request.req, player);
  if (!player) return puzzle;
  const game = await todaysGameOf(env.DB, player, day, item, request.todaysGame).catch((e) => (console.error("readGame", e), undefined));
  if (game === undefined) return puzzle;
  if (!game) return { ...puzzle, game: null };
  return { ...puzzle, game: { ...gameView(item, game), ...(game.done ? { stats: await getDailyStatsOrNull(env.DB, dayDate(day)) } : {}) } };
}

/** POST /api/daily/guess: a guess at today's Daily by an account (server state), or on signed progress. */
export async function guessDaily(env: Env, request: DailyRequest, rawBody: unknown): Promise<DailyGuessResult> {
  const secret = requireProgressSecret(env, "Daily");
  const body = parseGuess(rawBody, request.today);
  const { item } = await dailyPuzzle(env.DB, dayDate(body.day));
  // Today's puzzle with an account (every visitor has one; a new visitor's first guess makes it): server state.
  const player = await todaysPlayer(env, request.req, body.day, request.today, request.known);
  rememberZone(env, request.ctx, request.req, player);
  if (player) return guessAsAccount(env.DB, secret, { player, item, body, todaysGame: request.todaysGame });
  return guessOnSignedProgress(env.DB, secret, request, item, body);
}

function parseGuess(rawBody: unknown, todayNumber: number): DailyGuessBody {
  const body = parseBody(DailyGuessBody, rawBody, { other: "Bad guess." });
  // The player's today is their local date, never more than a day from UTC's.
  if (body.day > todayNumber) throw new HttpError(400, "That puzzle isn't out yet.");
  return body;
}

type AccountGuess = { player: Player; item: Puzzle; body: DailyGuessBody; todaysGame?: TodaysGame };

/**
 * The server's copy of the game is the only one that counts. Each guess moves it on only from the state it was made
 * against, so a double tap, a re-sent request or a guess from another device in between is answered with the game
 * as it stands (`counted: false`), and a finish is recorded once.
 */
async function guessAsAccount(db: D1Database, secret: string, guess: AccountGuess) {
  try {
    return await playAccountGuess(db, secret, guess);
  } catch (e) {
    console.error("Daily state unavailable", e);
    throw new HttpError(503, "Daily is unavailable right now. Try again soon.");
  }
}

async function playAccountGuess(db: D1Database, secret: string, { player, item, body, todaysGame }: AccountGuess) {
  const puzzle = progressPuzzle(body.day, await ownerTag(secret, player.account_id));
  const from = await todaysGameOf(db, player, body.day, item, todaysGame);
  const reply = (game: DailyGame, newlyLocked: number, counted: boolean, record: DailyRecord | null = null) =>
    accountGuessResult(db, secret, { player, day: body.day, item, puzzle, game, newlyLocked, counted, record });
  if (from?.done || (body.made !== undefined && body.made !== (from?.guesses ?? 0))) return reply(from ?? FRESH_GAME, 0, false);
  const start = from ?? FRESH_GAME;
  const { game, newlyLocked } = playGuess(item, start, body.guess);
  const { saved, record } = await saveGuess(db, player, body.day, item, from, game);
  if (saved) return reply(game, newlyLocked.length, true, record);
  // Another request moved the game first.
  return reply((await readGame(db, player.id, body.day, item)) ?? start, 0, false);
}

type AccountGuessResult = { player: Player; day: number; item: Puzzle; puzzle: string; game: DailyGame; newlyLocked: number; counted: boolean; record: DailyRecord | null };

async function accountGuessResult(db: D1Database, secret: string, r: AccountGuessResult) {
  const view = gameView(r.item, r.game);
  const rest = r.game.done
    ? { stats: await getDailyStatsOrNull(db, dayDate(r.day)), record: r.record ?? (await readDailyRecord(db, r.player.id, r.day)) }
    : { progress: await signProgress(secret, r.puzzle, { stage: view.stage, locked: r.game.locked }) };
  return { ...view, newlyLocked: r.newlyLocked, counted: r.counted, ...rest };
}

/** What the page shows of a game: the board at its stage, the clue once earned, the answer once done. */
function gameView(item: Puzzle, g: DailyGame) {
  const stage = stageOf(g);
  return {
    done: g.done,
    solved: g.solved,
    stage,
    locked: g.locked,
    attempts: g.attempts,
    hint: clueAt(item, stage, g.done),
    board: boardAt(item, g.done ? LAST_STAGE : stage, g.locked, g.done),
    ...(g.done ? ended(item) : {}),
  };
}

/**
 * Archive days (practice), and today's for a guest: no token (sent without one, as a script might) or over the
 * new-player limit. Stateless, on signed progress. Nothing here counts in the day's stats: archive days are
 * practice, and today's stats count each account's one game, not a guest's, which could be replayed from its last
 * token or played again.
 */
async function guessOnSignedProgress(db: D1Database, secret: string, request: DailyRequest, item: Puzzle, body: DailyGuessBody) {
  const { stage, locked } = await readSignedProgress(db, secret, request, item, body);
  const result = playGuess(item, { ...FRESH_GAME, locked }, body.guess);
  const nowLocked = result.game.locked;
  const newlyLocked = result.newlyLocked.length;
  if (result.game.solved || isLastStage(stage)) {
    const solved = result.game.solved;
    return {
      done: true,
      solved,
      stage,
      newlyLocked,
      locked: nowLocked,
      ...ended(item),
      hint: item.hint,
      board: boardAt(item, LAST_STAGE, nowLocked, true),
      stats: await getDailyStatsOrNull(db, dayDate(body.day)),
    };
  }
  const next = stage + 1;
  const puzzle = progressPuzzle(body.day, body.day === request.today ? GUEST_OWNER : undefined);
  return {
    done: false,
    solved: false,
    stage: next,
    newlyLocked,
    locked: nowLocked,
    hint: clueAt(item, next, false),
    board: boardAt(item, next, nowLocked, false),
    progress: await signProgress(secret, puzzle, { stage: next, locked: nowLocked }),
  };
}

/**
 * The progress the guess was made from. A page left open past midnight holds the token it got while this was today's,
 * named for its player (or "guest"): carry that on, but never another player's.
 */
async function readSignedProgress(db: D1Database, secret: string, request: DailyRequest, item: Puzzle, body: DailyGuessBody) {
  const isToday = body.day === request.today;
  const words = wordTokens(item.text).length;
  const progress = await readProgress(secret, progressPuzzle(body.day, isToday ? GUEST_OWNER : undefined), body.progress, words);
  if (isToday || progress.stage !== 0) return progress;
  const token = readToken(request.req);
  const me = request.known !== undefined ? request.known : token ? await findPlayer(db, token).catch((e) => (console.warn("findPlayer", e), null)) : null;
  return readProgress(secret, progressPuzzle(body.day, me ? await ownerTag(secret, me.account_id) : GUEST_OWNER), body.progress, words);
}
