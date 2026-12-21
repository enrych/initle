import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, randomString } from "@initle/core";
import { Hono } from "hono";
import { getServerByName } from "partyserver";
import { type AppEnv, ctxOf, CODE_RE, error, json, readJson, requirePlayer } from "../http";
import { inviteTargets, recordInvites } from "../invites";
import { TOO_FAST, allowed, limit } from "../limits";
import type { Player } from "../social";

export const rooms = new Hono<AppEnv>()
  /**
   * A plain room needs nothing. With `{ invite: [friend codes] }` ("Start room" on the friends list) it needs a
   * player: they own the room (host even if a friend joins first) and their friends are invited at once.
   */
  .post("/api/rooms", limit("room"), async (c) => {
    const env = c.env, req = c.req.raw;
    const body = (await readJson(req)) as { invite?: unknown } | null;
    let owner: { me: Player; targets: Awaited<ReturnType<typeof inviteTargets>> } | null = null;
    if (body?.invite !== undefined) {
      const me = await requirePlayer(env, req, c.var.player);
      if (me instanceof Response) return me;
      if (!(await allowed(env, "invite", { account: me.account_id }))) return error(429, TOO_FAST);
      owner = { me, targets: await inviteTargets(env, me, body.invite) };
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = randomString(ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH);
      const stub = await getServerByName(env.Room, code);
      if (!(await stub.create(code, owner?.me.account_id, owner?.targets))) continue;
      if (!owner) return json({ code });
      // A fresh room takes every invite (at most 9, deduplicated).
      await recordInvites(env, ctxOf(c), owner.me, code, owner.targets);
      return json({ code, invited: owner.targets.map((t) => t.friendId) });
    }
    return error(503, "Couldn't find a free room code. Try again.");
  })
  .get("/api/rooms/:code{[A-Z]+}", async (c) => {
    const code = c.req.param("code");
    if (!CODE_RE.test(code)) return json({ exists: false });
    const stub = await getServerByName(c.env.Room, code);
    return json(await stub.status());
  });
