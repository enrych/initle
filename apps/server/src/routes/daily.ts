import { CONFIG, DailyGuessBody, type Item, buildBoard, cleanText, dayDate, evaluateGuess, ownerTag, readProgress, signProgress, wordTokens } from "@initle/core";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { dailyPuzzle } from "../content";
import { type DailyGame, findPlayerGame, readGame, saveGuess } from "../daily";
import { getDailyStats } from "../db";
import { type AppEnv, ctxOf, error, json, mayCreate, playerToday, progressSecret, readJson, rememberZone, requestZone, today, visit } from "../http";
import { limit } from "../limits";
import { type Player, ensurePlayer, findPlayer, readToken } from "../social";

// Solo, archive Dailies and guests without an account are stateless: the browser keeps its progress, but only as a
// token the server signed (see core progress.ts). Today's Daily with an account is kept by the server (src/daily.ts).

/** A day's puzzle: the Daily of its calendar date (puzzles.daily_date). */
const dailyMeta = (env: Env, day: number) => dailyPuzzle(env.DB, dayDate(day));

/**
 * What a progress token is for. Today's tokens also name whose game they are (an account's opaque owner tag, core
 * ownerTag, or "guest" on the stateless path), so one account's token can't be moved onto another account's game
 * (#62). Unnamed `daily:<day>` tokens are archive days.
 */
const puzzleOf = (day: number, owner?: string) => (owner ? `daily:${day}:${owner}` : `daily:${day}`);

const FRESH_GAME: DailyGame = { guesses: 0, locked: [], attempts: [], done: false, solved: false };

/** What the page shows of a game: the board at its stage, the clue once earned, the answer once done. */
function gameView(item: Item, g: DailyGame) {
  const stage = g.done ? g.guesses - 1 : g.guesses;
  return {
    done: g.done,
    solved: g.solved,
    stage,
    locked: g.locked,
    attempts: g.attempts,
    hint: g.done || stage >= 2 ? item.hint : null,
    board: buildBoard(item.text, g.done ? CONFIG.STAGES - 1 : stage, new Set(g.locked), g.done),
    ...(g.done ? { answer: item.text } : {}),
  };
}

/**
 * `day`: the player's today (#91: their local date, within a day of UTC's), set by withToday for every request.
 * `today`: the player's game of that day, read with the player. Absent: not read.
 */
type DailyEnv = AppEnv & { Variables: { day: number; today?: { day: number; game: DailyGame | null } } };

/**
 * The token's player and today's game in one trip to D1 (#93). After the rate limit: an over-limit request costs no
 * read, and a player the limit looked up (cold token cache) is reused, then only its game is read (by the handler).
 * A new visitor's player is made here (within the per-IP limit). D1 trouble leaves both unset: the handler decides.
 */
const withToday = createMiddleware<DailyEnv>(async (c, next) => {
  const token = readToken(c.req.raw);
  // The zone the page sends; without one (an old page, a script), the player's stored one once they're known.
  let day = c.var.player ? playerToday(c.req.raw, c.var.player) : today(requestZone(c.req.raw));
  c.set("day", day);
  // A GET for an archive day needs no player.
  if (token && c.var.player === undefined && (c.req.method !== "GET" || requestedDay(new URL(c.req.url), day) === day)) {
    try {
      const { item } = await dailyMeta(c.env, day);
      const found = await findPlayerGame(c.env.DB, token, item);
      if (found) {
        c.set("player", found.player);
        const stored = playerToday(c.req.raw, found.player);
        if (stored !== day) {
          day = stored;
          c.set("day", day);
          c.set("today", { day, game: await readGame(c.env.DB, found.player.id, (await dailyMeta(c.env, day)).item) });
        } else c.set("today", { day, game: found.game });
      } else {
        // New: make it (a parallel request may have made it first, and played: its game is read).
        const made = await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw));
        c.set("player", made);
        if (made) c.set("today", { day, game: await readGame(c.env.DB, made.id, item) });
      }
    } catch (e) {
      console.error("Daily player lookup", e);
    }
  }
  await next();
});

/** Today's player for a Daily request, or null (no token, over the new-player limit, or D1 trouble): a guest. `known`: already looked up (c.var.player). */
async function dailyPlayer(env: Env, req: Request, day: number, todayNum: number, known?: Player | null): Promise<Player | null> {
  const token = readToken(req);
  if (!token || day !== todayNum) return null;
  if (known !== undefined) return known;
  return ensurePlayer(env.DB, token, mayCreate(env, req)).catch((e) => (console.error("ensurePlayer", e), null));
}

/** The day asked for, up to the player's today `todayNum`. */
function requestedDay(url: URL, todayNum: number): number {
  const requested = Number(url.searchParams.get("day") ?? todayNum);
  return Number.isInteger(requested) && requested >= 1 && requested <= todayNum ? requested : todayNum;
}

/** The game read with the player (withToday) if it's for `day`, else from D1. */
const gameOf = (env: Env, player: Player, day: number, item: Item, read?: DailyEnv["Variables"]["today"]) =>
  read?.day === day ? Promise.resolve(read.game) : readGame(env.DB, player.id, item);

async function getDaily(env: Env, req: Request, ctx: ExecutionContext, url: URL, todayNum: number, known?: Player | null, read?: DailyEnv["Variables"]["today"]): Promise<Response> {
  const day = requestedDay(url, todayNum);
  const { item, packName } = await dailyMeta(env, day);
  const puzzle = {
    day,
    date: dayDate(day),
    today: todayNum,
    pack: packName,
    stages: CONFIG.STAGES,
    wordCount: wordTokens(item.text).length,
    board: buildBoard(item.text, 0, new Set(), false),
  };
  // Today's game of this account, whichever device played it: null before its first guess. Absent for a guest
  // (no account) and on archive days: the page then keeps its own progress.
  const player = await dailyPlayer(env, req, day, todayNum, known);
  rememberZone(env, ctx, req, player);
  if (!player) return json(puzzle);
  const game = await gameOf(env, player, day, item, read).catch((e) => (console.error("readGame", e), undefined));
  if (game === undefined) return json(puzzle);
  if (!game) return json({ ...puzzle, game: null });
  return json({ ...puzzle, game: { ...gameView(item, game), ...(game.done ? { stats: await getDailyStats(env.DB, item.id).catch(() => null) } : {}) } });
}

/**
 * A guess at today's Daily by an account: the server's copy of the game is the only one that counts. Each guess
 * moves it on only from the state it was made against, so a double tap, a re-sent request or a guess from another
 * device in between is answered with the game as it stands (`counted: false`), and a finish is recorded once.
 */
async function accountGuess(env: Env, req: Request, ctx: ExecutionContext, player: Player, body: DailyGuessBody, item: Item, secret: string, read?: DailyEnv["Variables"]["today"]): Promise<Response> {
  const { day } = body;
  const puzzle = puzzleOf(day, await ownerTag(secret, player.account_id));
  const from = await gameOf(env, player, day, item, read);
  const reply = async (g: DailyGame, newlyLocked: number, counted: boolean) => {
    const view = gameView(item, g);
    const rest = g.done
      ? { stats: await getDailyStats(env.DB, item.id).catch(() => null) }
      : { progress: await signProgress(secret, puzzle, { stage: view.stage, locked: g.locked }) };
    return json({ ...view, newlyLocked, counted, ...rest });
  };

  if (from?.done || (body.made !== undefined && body.made !== (from?.guesses ?? 0))) {
    visit(env, ctx, req, [], player);
    return reply(from ?? FRESH_GAME, 0, false);
  }
  const start = from ?? FRESH_GAME;
  const result = evaluateGuess(item.text, item.aliases, cleanText(body.guess), start.locked);
  const guesses = start.guesses + 1;
  const to: DailyGame = {
    guesses,
    locked: [...start.locked, ...result.newlyLocked],
    attempts: [...start.attempts, { guess: body.guess, newlyLocked: result.newlyLocked.length }],
    solved: result.solved,
    done: result.solved || guesses >= CONFIG.STAGES,
  };
  if (!(await saveGuess(env.DB, player, day, item, from, to))) {
    // Another request moved the game first.
    visit(env, ctx, req, [], player);
    return reply((await readGame(env.DB, player.id, item)) ?? start, 0, false);
  }
  if (to.done) {
    visit(env, ctx, req, [{ event: "daily_finished", properties: { day, solved: to.solved, stage: guesses - 1 }, once: true }], player);
  } else visit(env, ctx, req, [], player);
  return reply(to, result.newlyLocked.length, true);
}

async function dailyGuess(env: Env, req: Request, ctx: ExecutionContext, todayNum: number, known?: Player | null, read?: DailyEnv["Variables"]["today"]): Promise<Response> {
  const secret = progressSecret(env, "Daily");
  if (secret instanceof Response) return secret;
  const parsed = DailyGuessBody.safeParse(await readJson(req));
  if (!parsed.success) return error(400, "Bad guess.");
  const { day, guess } = parsed.data;
  // The player's today is their local date, never more than a day from UTC's (#82 D16).
  if (day > todayNum) return error(400, "That puzzle isn't out yet.");
  const { item } = await dailyMeta(env, day);

  // Today's puzzle with an account (every visitor has one, #44; a new visitor's first guess makes it): server state.
  const player = await dailyPlayer(env, req, day, todayNum, known);
  rememberZone(env, ctx, req, player);
  if (player) {
    try {
      return await accountGuess(env, req, ctx, player, parsed.data, item, secret, read);
    } catch (e) {
      console.error("Daily state unavailable", e);
      return error(503, "Daily is unavailable right now. Try again soon.");
    }
  }

  // Archive days (practice), and today's for a guest: no token (sent without one, as a script might) or over the
  // new-player limit. Stateless, on signed progress.
  const puzzle = puzzleOf(day, day === todayNum ? "guest" : undefined);
  const words = wordTokens(item.text).length;
  let progress = await readProgress(secret, puzzle, parsed.data.progress, words);
  if (day !== todayNum && progress.stage === 0) {
    // A page left open past midnight holds the token it got while this was today's, named for its player (or
    // "guest"): carry that on, but never another player's.
    const token = readToken(req);
    const me = known !== undefined ? known : token ? await findPlayer(env.DB, token).catch(() => null) : null;
    progress = await readProgress(secret, puzzleOf(day, me ? await ownerTag(secret, me.account_id) : "guest"), parsed.data.progress, words);
  }
  const { stage, locked } = progress;
  const result = evaluateGuess(item.text, item.aliases, cleanText(guess), locked);
  const nowLocked = [...locked, ...result.newlyLocked];

  const finish = async (solvedStage: number | null) => {
    // Nothing here counts in the day's stats: archive days are practice, and today's stats count each account's one
    // game (accountGuess), not a guest's, which could be replayed from its last token or played again (#62).
    // Today's puzzle only, once per player (replaying the last progress token can't re-send it).
    const finished = { event: "daily_finished", properties: { day, solved: solvedStage !== null, stage: solvedStage ?? stage }, once: true };
    visit(env, ctx, req, day === todayNum ? [finished] : [], known);
    const stats = await getDailyStats(env.DB, item.id).catch(() => null);
    return json({
      done: true,
      solved: solvedStage !== null,
      stage: solvedStage ?? stage,
      newlyLocked: result.newlyLocked.length,
      locked: nowLocked,
      answer: item.text,
      hint: item.hint,
      board: buildBoard(item.text, CONFIG.STAGES - 1, new Set(nowLocked), true),
      stats,
    });
  };

  if (result.solved) return finish(stage);
  if (stage >= CONFIG.STAGES - 1) return finish(null);
  visit(env, ctx, req, [], known);
  const next = stage + 1;
  return json({
    done: false,
    solved: false,
    stage: next,
    newlyLocked: result.newlyLocked.length,
    locked: nowLocked,
    hint: next >= 2 ? item.hint : null,
    board: buildBoard(item.text, next, new Set(nowLocked), false),
    progress: await signProgress(secret, puzzle, { stage: next, locked: nowLocked }),
  });
}

export const daily = new Hono<DailyEnv>()
  .get("/api/daily", withToday, (c) => getDaily(c.env, c.req.raw, ctxOf(c), new URL(c.req.url), c.var.day, c.var.player, c.var.today))
  .post("/api/daily/guess", limit("daily"), withToday, (c) => dailyGuess(c.env, c.req.raw, ctxOf(c), c.var.day, c.var.player, c.var.today));
