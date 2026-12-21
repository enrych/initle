import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, ROOM_CODE_RE, type InviteTarget, randomString } from "@initle/core";
import { Hono } from "hono";
import { getServerByName } from "partyserver";
import { HttpError, respondToError } from "../platform/errors";
import { TOO_FAST, allowed } from "../platform/rate-limits";
import { readJson } from "../platform/request";
import { ctxOf, error, json } from "../platform/responses";
import type { Player } from "../players/player";
import { type PlayerEnv, limit, player, requirePlayer, requireToken } from "../players/resolve-player";
import { INVITE_ID_RE, answerInvite, inviteTargets, inviteToRoom, listInvites, recordInvites } from "./invites";

/** Random codes tried before a new room gives up. */
const MAX_CODE_ATTEMPTS = 8;

type RoomOwner = { me: Player; targets: InviteTarget[] };

/** "Start room" on the friends list: the player owns the room and their friends are invited at once. */
async function roomOwner(env: Env, req: Request, known: Player | null | undefined, invite: unknown): Promise<RoomOwner> {
  const me = await requirePlayer(env, req, known);
  if (!(await allowed(env, "invite", { account: me.account_id }))) throw new HttpError(429, TOO_FAST);
  return { me, targets: await inviteTargets(env, me, invite) };
}

/** A new room under a free random code: its code, or null when none was free. */
async function createRoom(env: Env, owner: RoomOwner | null): Promise<string | null> {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    const code = randomString(ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH);
    const stub = await getServerByName(env.Room, code);
    if (await stub.create(code, owner?.me.account_id, owner?.targets)) return code;
  }
  return null;
}

export const rooms = new Hono<PlayerEnv>()
  .onError(respondToError)
  /** A plain room needs nothing. With `{ invite: [friend codes] }` it needs a player, who owns it (host even if a friend joins first). */
  .post("/api/rooms", limit("room"), async (c) => {
    const body = (await readJson(c.req.raw)) as { invite?: unknown } | null;
    const owner = body?.invite !== undefined ? await roomOwner(c.env, c.req.raw, c.var.player, body.invite) : null;
    const code = await createRoom(c.env, owner);
    if (!code) return error(503, "Couldn't find a free room code. Try again.");
    if (!owner) return json({ code });
    // A fresh room takes every invite (at most 9, deduplicated).
    await recordInvites(c.env, ctxOf(c), owner.me, code, owner.targets);
    return json({ code, invited: owner.targets.map((t) => t.friendId) });
  })
  .get("/api/rooms/:code{[A-Z]+}", async (c) => {
    const code = c.req.param("code");
    if (!ROOM_CODE_RE.test(code)) return json({ exists: false });
    return json(await (await getServerByName(c.env.Room, code)).status());
  })
  // Room invites between friends: every path below needs a player first (an unknown one without a token is a 401).
  .use("/api/invites*", player)
  .use("/api/rooms/:code/invites", player)
  .get("/api/invites", async (c) => json({ invites: await listInvites(c.env, c.var.player!) }))
  .post("/api/rooms/:code/invites", limit("invite"), async (c) => {
    const room = c.req.param("code");
    if (!ROOM_CODE_RE.test(room)) return error(404, "That room doesn't exist.");
    const body = (await readJson(c.req.raw)) as { friends?: unknown } | null;
    return json({ invited: await inviteToRoom(c.env, ctxOf(c), c.var.player!, requireToken(c.req.raw), room, body?.friends) });
  })
  .post("/api/invites/:id/:answer{accept|decline}", limit("invite-answer"), async (c) => {
    const id = c.req.param("id");
    if (!INVITE_ID_RE.test(id)) return error(404, "No such invite.");
    return json(await answerInvite(c.env, ctxOf(c), c.var.player!, id, c.req.param("answer") === "accept" ? "accepted" : "declined"));
  });
