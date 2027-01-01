import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { type ReceivedAtVariables, stampReceivedAt } from "../platform/received-at";
import { BAD_REQUEST, parseBody, readJson } from "../platform/request";
import { ENTRY_INVALID } from "../names/entry-invalid";
import { ctxOf, json } from "../platform/responses";
import { type Player, playerToday } from "../players/player";
import { zoneAfterRequest } from "../players/time-zone-change";
import { calendarNow } from "../platform/calendar";
import { requestZone, today } from "../platform/time-zones";
import { type PlayerEnv, limit, player, resolvePlayer } from "../players/resolve-player";
import { limitIp } from "../platform/rate-limits";
import { friendsBoard, globalBoard } from "./boards";
import { type DailyPlayer, checkDailyEntry, loadDailyGame, loadDailyToday, reportDailyEntry, startDailyGame } from "./daily";
import { DailyEntryRequest, DailyGamePath, DailyReportRequest, SharedResultPath } from "./requests";
import { loadResultImage } from "./result-image";

type DailyRoutesEnv = PlayerEnv & { Variables: ReceivedAtVariables };

/** The request's player, their zone after this request (which decides their today), and its Daily. */
function dailyPlayerOf(req: Request, player: Player): DailyPlayer {
  const zone = zoneAfterRequest(player.time_zone, requestZone(req), calendarNow());
  return { player, zone, today: today(zone) };
}

export const daily = new Hono<DailyRoutesEnv>()
  .onError(respondToError)
  .use("/api/daily/*", stampReceivedAt)
  .get("/api/daily", player, limit("daily-game"), async (c) => json(await loadDailyToday(c.env, ctxOf(c), dailyPlayerOf(c.req.raw, c.var.player), c.var.receivedAt)))
  .post("/api/daily/games", player, limit("daily-game"), async (c) => json(await startDailyGame(c.env, ctxOf(c), dailyPlayerOf(c.req.raw, c.var.player))))
  .get("/api/daily/games/:day", player, limit("daily-game"), async (c) => {
    const { day } = parseBody(DailyGamePath, c.req.param(), BAD_REQUEST);
    return json(await loadDailyGame(c.env, { playerId: c.var.player.id, day }, c.var.receivedAt));
  })
  .post("/api/daily/entries", player, limit("daily-entry"), async (c) => {
    const request = parseBody(DailyEntryRequest, await readJson(c.req.raw), ENTRY_INVALID);
    return json(await checkDailyEntry(c.env, ctxOf(c), c.var.player, request, c.var.receivedAt));
  })
  .post("/api/daily/reports", player, limit("daily-report"), async (c) => {
    const request = parseBody(DailyReportRequest, await readJson(c.req.raw), BAD_REQUEST);
    await reportDailyEntry(c.env, c.var.player, request, c.var.receivedAt);
    return json({ ok: true });
  })
  // Fetched by the apps that preview a shared result's link: no player.
  .get("/api/daily/result-images/:day/:code", limitIp("result-image"), async (c) => {
    const link = parseBody(SharedResultPath, c.req.param(), BAD_REQUEST);
    return loadResultImage(c.env, ctxOf(c), link, new URL(c.req.url).origin, c.var.receivedAt);
  })
  .get("/api/friends", player, async (c) => json({ players: await friendsBoard(c.env, c.var.player, playerToday(c.req.raw, c.var.player)) }))
  .get("/api/leaderboard", async (c) => {
    const me = await resolvePlayer(c);
    return json(await globalBoard(c.env, me, playerToday(c.req.raw, me)));
  });
