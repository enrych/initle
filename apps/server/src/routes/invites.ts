// Room invites between friends. Every path here needs a player first (an unknown one without a token is a 401).
import { Hono } from "hono";
import { type AppEnv, ctxOf, CODE_RE, error, json, limited, readJson, segment } from "../http";
import { INVITE_ID_RE, answerInvite, inviteToRoom, listInvites } from "../invites";
import { player } from "../middleware";
import { readToken } from "../social";

export const invites = new Hono<AppEnv>()
  .use("/api/invites*", player)
  .use("/api/rooms/:code/invites", player)
  .get("/api/invites", async (c) => json({ invites: await listInvites(c.env, c.var.player) }))
  .post("/api/rooms/:code/invites", async (c) => {
    const room = segment(c.req.path, 3);
    if (!CODE_RE.test(room)) return error(404, "That room doesn't exist.");
    const blocked = await limited(c.env.CREATE_LIMITER, c.var.player.id, "invite");
    if (blocked) return blocked;
    const body = (await readJson(c.req.raw)) as { friends?: unknown } | null;
    return json({ invited: await inviteToRoom(c.env, ctxOf(c), c.var.player, readToken(c.req.raw)!, room, body?.friends) });
  })
  .post("/api/invites/:id/:answer{accept|decline}", async (c) => {
    const id = segment(c.req.path, 3);
    if (!INVITE_ID_RE.test(id)) return error(404, "No such invite.");
    const blocked = await limited(c.env.GUESS_LIMITER, c.var.player.id, "invite-answer");
    if (blocked) return blocked;
    return json(await answerInvite(c.env, ctxOf(c), c.var.player, id, c.req.param("answer") === "accept" ? "accepted" : "declined"));
  });
