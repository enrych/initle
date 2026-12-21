import { dayDate } from "@initle/core";
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { readJson } from "../platform/request";
import { ctxOf, json } from "../platform/responses";
import { playerToday, readToken, requestedDay } from "../players/player";
import { ensurePlayer } from "../players/players";
import { limit, mayCreate, player } from "../players/resolve-player";
import { friendsBoard, globalBoard } from "./boards";
import { guessDaily, openDaily } from "./daily";
import { dailyPuzzle } from "./schedule";
import { type DailyEnv, withToday } from "./todays-player";

/** The Daily of `day` (puzzles.daily_date): its results are keyed by the puzzle. */
const dailyPuzzleId = async (db: D1Database, day: number) => (await dailyPuzzle(db, dayDate(day))).item.id;

export const daily = new Hono<DailyEnv>()
  .onError(respondToError)
  .get("/api/daily", withToday, async (c) => {
    const request = { req: c.req.raw, ctx: ctxOf(c), today: c.var.day, known: c.var.player, todaysGame: c.var.today };
    return json(await openDaily(c.env, request, requestedDay(new URL(c.req.url), c.var.day)));
  })
  .post("/api/daily/guess", limit("daily"), withToday, async (c) => {
    const request = { req: c.req.raw, ctx: ctxOf(c), today: c.var.day, known: c.var.player, todaysGame: c.var.today };
    return json(await guessDaily(c.env, request, await readJson(c.req.raw)));
  })
  .get("/api/friends", player, async (c) => {
    const day = requestedDay(new URL(c.req.url), playerToday(c.req.raw, c.var.player));
    const players = await friendsBoard(c.env.DB, c.var.player!, await dailyPuzzleId(c.env.DB, day));
    return json({ day, players });
  })
  .get("/api/leaderboard", async (c) => {
    const token = readToken(c.req.raw);
    const me = token ? await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw)) : null;
    const day = requestedDay(new URL(c.req.url), playerToday(c.req.raw, me));
    return json(await globalBoard(c.env.DB, day, await dailyPuzzleId(c.env.DB, day), me));
  });
