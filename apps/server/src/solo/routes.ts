// Solo practice (#194). No player is needed: the limits count per account, or per IP without one.
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { respondToError } from "../platform/errors";
import { parseBody, readJson } from "../platform/request";
import { json } from "../platform/responses";
import { type PlayerEnv, limit } from "../players/resolve-player";
import { SOLO_ENTRY_INVALID, SOLO_REQUEST_INVALID, SOLO_START_INVALID, SoloEntryRequest, SoloReportRequest, SoloRevealRequest, SoloStartRequest } from "./requests";
import { checkSoloEntry, reportSoloEntry, revealSoloGame, startSoloGame } from "./solo";

type SoloRoutesEnv = PlayerEnv & { Variables: { receivedAt: number } };

/**
 * When the Worker got the request. Set before the rate limit, whose lookups take time: an entry sent inside its
 * game's time counts however long the server then takes over it.
 */
const stampReceivedAt = createMiddleware<SoloRoutesEnv>(async (c, next) => {
  c.set("receivedAt", Date.now());
  await next();
});

export const solo = new Hono<SoloRoutesEnv>()
  .onError(respondToError)
  .use("/api/solo/*", stampReceivedAt)
  .post("/api/solo/games", limit("solo-game"), async (c) => {
    const { durationMs } = parseBody(SoloStartRequest, await readJson(c.req.raw), SOLO_START_INVALID);
    return json(await startSoloGame(c.env, durationMs, c.var.receivedAt));
  })
  .post("/api/solo/entries", limit("solo-entry"), async (c) => {
    const request = parseBody(SoloEntryRequest, await readJson(c.req.raw), SOLO_ENTRY_INVALID);
    return json(await checkSoloEntry(c.env, request, c.var.receivedAt));
  })
  .post("/api/solo/reveal", limit("solo-game"), async (c) => {
    const request = parseBody(SoloRevealRequest, await readJson(c.req.raw), SOLO_REQUEST_INVALID);
    return json(await revealSoloGame(c.env, request, c.var.receivedAt));
  })
  .post("/api/solo/reports", limit("solo-report"), async (c) => {
    const request = parseBody(SoloReportRequest, await readJson(c.req.raw), SOLO_REQUEST_INVALID);
    await reportSoloEntry(c.env, request, c.var.receivedAt);
    return json({ ok: true });
  });
