import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { getPacks, packSummaries } from "../catalogue/puzzles";
import { readJson } from "../platform/request";
import { json } from "../platform/responses";
import { readToken } from "../players/player";
import { type PlayerEnv, limit } from "../players/resolve-player";
import { giveUpSolo, guessSolo, nextSolo } from "./solo";

export const solo = new Hono<PlayerEnv>()
  .onError(respondToError)
  .get("/api/packs", async (c) => json({ packs: packSummaries(await getPacks(c.env.DB)) }))
  .post("/api/solo/next", limit("solo"), async (c) => json(await nextSolo(c.env, { token: readToken(c.req.raw), known: c.var.player }, await readJson(c.req.raw))))
  .post("/api/solo/guess", limit("solo"), async (c) => json(await guessSolo(c.env, await readJson(c.req.raw))))
  .post("/api/solo/giveup", limit("solo"), async (c) => json(await giveUpSolo(c.env, await readJson(c.req.raw))));
