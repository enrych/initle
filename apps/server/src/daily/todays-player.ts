// Who is playing today's Daily, read with their game in one trip where it can be.
import { type Item, dayDate } from "@initle/core";
import { createMiddleware } from "hono/factory";
import { requestZone, today } from "../platform/time-zones";
import { type Player, playerToday, readToken, requestedDay } from "../players/player";
import { ensurePlayer } from "../players/players";
import { type PlayerEnv, mayCreate } from "../players/resolve-player";
import type { DailyGame } from "./game";
import { findPlayerGame, readGame } from "./results-repo";
import { dailyPuzzle } from "./schedule";

/** The player's game of `day`, read with the player. */
export type TodaysGame = { day: number; game: DailyGame | null };

/**
 * `day`: the player's today (their local date, within a day of UTC's), set by withToday for every request.
 * `today`: the player's game of that day, read with the player. Absent: not read.
 */
export type DailyEnv = PlayerEnv & { Variables: { day: number; today?: TodaysGame } };

/**
 * The token's player and today's game in one trip to D1. After the rate limit: an over-limit request costs no read,
 * and a player the limit looked up (cold token cache) is reused, then only its game is read (by the handler). A new
 * visitor's player is made here (within the per-IP limit). D1 trouble leaves both unset: the handler decides.
 */
export const withToday = createMiddleware<DailyEnv>(async (c, next) => {
  const token = readToken(c.req.raw);
  // The zone the page sends; without one (an old page, a script), the player's stored one once they're known.
  const day = c.var.player ? playerToday(c.req.raw, c.var.player) : today(requestZone(c.req.raw));
  c.set("day", day);
  const isArchiveRead = c.req.method === "GET" && requestedDay(new URL(c.req.url), day) !== day;
  if (token && c.var.player === undefined && !isArchiveRead) {
    try {
      await loadPlayerAndTodaysGame(c, token, day);
    } catch (e) {
      console.error("Daily player lookup", e);
    }
  }
  await next();
});

type DailyContext = { env: Env; req: { raw: Request }; set: <K extends "player" | "day" | "today">(key: K, value: DailyEnv["Variables"][K]) => void };

async function loadPlayerAndTodaysGame(c: DailyContext, token: string, day: number): Promise<void> {
  const db = c.env.DB;
  const { item } = await dailyPuzzle(db, dayDate(day));
  const found = await findPlayerGame(db, token, day, item);
  if (!found) {
    // New: make it (a parallel request may have made it first, and played: its game is read).
    const made = await ensurePlayer(db, token, mayCreate(c.env, c.req.raw));
    c.set("player", made);
    if (made) c.set("today", { day, game: await readGame(db, made.id, day, item) });
    return;
  }
  c.set("player", found.player);
  const storedDay = playerToday(c.req.raw, found.player);
  if (storedDay === day) return c.set("today", { day, game: found.game });
  // The request named no zone and the player's stored one is on another date: their today is that one.
  c.set("day", storedDay);
  c.set("today", { day: storedDay, game: await readGame(db, found.player.id, storedDay, (await dailyPuzzle(db, dayDate(storedDay))).item) });
}

/**
 * Today's player for a Daily request, or null (no token, an archive day, over the new-player limit, or D1 trouble):
 * a guest. `known`: already looked up (c.var.player).
 */
export async function todaysPlayer(env: Env, req: Request, day: number, todayNumber: number, known?: Player | null): Promise<Player | null> {
  const token = readToken(req);
  if (!token || day !== todayNumber) return null;
  if (known !== undefined) return known;
  return ensurePlayer(env.DB, token, mayCreate(env, req)).catch((e) => (console.error("ensurePlayer", e), null));
}

/** The game read with the player (withToday) if it's for `day`, else from D1. */
export const todaysGameOf = (db: D1Database, player: Player, day: number, item: Item, read?: TodaysGame) =>
  read?.day === day ? Promise.resolve(read.game) : readGame(db, player.id, day, item);
