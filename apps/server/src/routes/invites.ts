// Room invites between friends. Every path here needs a player first (an unknown one without a token is a 401).
import { Hono } from "hono";
import { type AppEnv, ctxOf, CODE_RE, error, json, readJson } from "../http";
import { INVITE_ID_RE, answerInvite, inviteToRoom, listInvites } from "../invites";
import { limit } from "../limits";
import { player } from "../middleware";
import { readToken } from "../social";

export const invites = new Hono<AppEnv>()
  .use("/api/invites*", player)
  .use("/api/rooms/:code/invites", player)
  .get("/api/invites", async (c) => json({ invites: await listInvites(c.env, c.var.player) }))
  .post("/api/rooms/:code/invites", limit("invite"), async (c) => {
    const room = c.req.param("code");
    if (!CODE_RE.test(room)) return error(404, "That room doesn't exist.");
    const body = (await readJson(c.req.raw)) as { friends?: unknown } | null;
    return json({ invited: await inviteToRoom(c.env, ctxOf(c), c.var.player, readToken(c.req.raw)!, room, body?.friends) });
  })
  .post("/api/invites/:id/:answer{accept|decline}", limit("invite-answer"), async (c) => {
    const id = c.req.param("id");
    if (!INVITE_ID_RE.test(id)) return error(404, "No such invite.");
    return json(await answerInvite(c.env, ctxOf(c), c.var.player, id, c.req.param("answer") === "accept" ? "accepted" : "declined"));
  });
