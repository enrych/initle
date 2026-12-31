// Solo practice (#194). No player is needed: the limits count per account, or per IP without one.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { type ReceivedAtVariables, stampReceivedAt } from "../platform/received-at";
import { BAD_REQUEST, parseBody, readJson } from "../platform/request";
import { ENTRY_INVALID } from "../names/entry-invalid";
import { ctxOf, json } from "../platform/responses";
import { type PlayerEnv, limit } from "../players/resolve-player";
import { SOLO_START_INVALID, SoloEndRequest, SoloEntryRequest, SoloReportRequest, SoloRevealRequest, SoloStartRequest } from "./requests";
import { checkSoloEntry, endSoloGame, reportSoloEntry, revealSoloGame, startSoloGame } from "./solo";

type SoloRoutesEnv = PlayerEnv & { Variables: ReceivedAtVariables };

export const solo = new Hono<SoloRoutesEnv>()
  .onError(respondToError)
  .use("/api/solo/*", stampReceivedAt)
  .post("/api/solo/games", limit("solo-game"), async (c) => {
    const request = parseBody(SoloStartRequest, await readJson(c.req.raw), SOLO_START_INVALID);
    return json(await startSoloGame(c.env, ctxOf(c), request, c.var.receivedAt));
  })
  .post("/api/solo/entries", limit("solo-entry"), async (c) => {
    const request = parseBody(SoloEntryRequest, await readJson(c.req.raw), ENTRY_INVALID);
    return json(await checkSoloEntry(c.env, ctxOf(c), request, c.var.receivedAt));
  })
  .post("/api/solo/endings", limit("solo-game"), async (c) => {
    const request = parseBody(SoloEndRequest, await readJson(c.req.raw), BAD_REQUEST);
    return json(await endSoloGame(c.env, request, c.var.receivedAt));
  })
  .post("/api/solo/reveal", limit("solo-game"), async (c) => {
    const request = parseBody(SoloRevealRequest, await readJson(c.req.raw), BAD_REQUEST);
    return json(await revealSoloGame(c.env, request, c.var.receivedAt));
  })
  .post("/api/solo/reports", limit("solo-report"), async (c) => {
    const request = parseBody(SoloReportRequest, await readJson(c.req.raw), BAD_REQUEST);
    await reportSoloEntry(c.env, request, c.var.receivedAt);
    return json({ ok: true });
  });
