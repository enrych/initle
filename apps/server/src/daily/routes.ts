import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { json } from "../platform/responses";
import { type PlayerEnv, player, resolvePlayer } from "../players/resolve-player";
import { friendsBoard, globalBoard } from "./boards";

export const daily = new Hono<PlayerEnv>()
  .onError(respondToError)
  .get("/api/friends", player, async (c) => json({ players: await friendsBoard(c.env.DB, c.var.player!) }))
  .get("/api/leaderboard", async (c) => json(await globalBoard(c.env.DB, await resolvePlayer(c.env, c.req.raw, c.var.player))));
