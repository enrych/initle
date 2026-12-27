import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { type ReceivedAtVariables, stampReceivedAt } from "../platform/received-at";
import { BAD_REQUEST, parseBody, readJson } from "../platform/request";
import { ENTRY_INVALID } from "../names/entry-invalid";
import { json } from "../platform/responses";
import { type Player, playerToday } from "../players/player";
import { zonesAfterRequest } from "../players/time-zone-change";
import { calendarNow } from "../platform/calendar";
import { requestZone, today } from "../platform/time-zones";
import { type PlayerEnv, limit, player, resolvePlayer } from "../players/resolve-player";
import { friendsBoard, globalBoard } from "./boards";
import { type DailyPlayer, checkDailyEntry, finishDailyGame, loadDailyToday, reportDailyEntry, startDailyGame } from "./daily";
import { DailyEntryRequest, DailyReportRequest, DailyResultRequest } from "./requests";

type DailyRoutesEnv = PlayerEnv & { Variables: ReceivedAtVariables };

/** The request's player, their zones after this request (the stored one decides their today), and its Daily. */
function dailyPlayerOf(req: Request, player: Player): DailyPlayer {
  const zones = zonesAfterRequest(player, requestZone(req), calendarNow());
  return { player, zones, today: today(zones.time_zone) };
}

export const daily = new Hono<DailyRoutesEnv>()
  .onError(respondToError)
  .use("/api/daily/*", stampReceivedAt)
  .get("/api/daily", player, async (c) => json(await loadDailyToday(c.env, dailyPlayerOf(c.req.raw, c.var.player), c.var.receivedAt)))
  .post("/api/daily/games", player, limit("daily-game"), async (c) => json(await startDailyGame(c.env, dailyPlayerOf(c.req.raw, c.var.player), c.var.receivedAt)))
  .post("/api/daily/entries", player, limit("daily-entry"), async (c) => {
    const request = parseBody(DailyEntryRequest, await readJson(c.req.raw), ENTRY_INVALID);
    return json(await checkDailyEntry(c.env, c.var.player, request, c.var.receivedAt));
  })
  .post("/api/daily/results", player, limit("daily-game"), async (c) => {
    const { day } = parseBody(DailyResultRequest, await readJson(c.req.raw), BAD_REQUEST);
    return json(await finishDailyGame(c.env, dailyPlayerOf(c.req.raw, c.var.player), day, c.var.receivedAt));
  })
  .post("/api/daily/reports", player, limit("daily-report"), async (c) => {
    const request = parseBody(DailyReportRequest, await readJson(c.req.raw), BAD_REQUEST);
    await reportDailyEntry(c.env, c.var.player, request, c.var.receivedAt);
    return json({ ok: true });
  })
  .get("/api/friends", player, async (c) => json({ players: await friendsBoard(c.env.DB, c.var.player, playerToday(c.req.raw, c.var.player)) }))
  .get("/api/leaderboard", async (c) => {
    const me = await resolvePlayer(c.env, c.req.raw, c.var.player);
    return json(await globalBoard(c.env.DB, me, playerToday(c.req.raw, me)));
  });
