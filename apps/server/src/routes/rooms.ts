import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "@initle/core";
import { Hono } from "hono";
import { getServerByName } from "partyserver";
import { type AppEnv, ctxOf, CODE_RE, error, json, limited, readJson, requirePlayer } from "../http";
import { inviteTargets, recordInvites } from "../invites";
import { rateLimit } from "../middleware";
import type { Player } from "../social";

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(ROOM_CODE_LENGTH));
  return [...bytes].map((b) => ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]).join("");
}

export const rooms = new Hono<AppEnv>()
  /**
   * A plain room needs nothing. With `{ invite: [friend codes] }` ("Start room" on the friends list) it needs a
   * player: they own the room (host even if a friend joins first) and their friends are invited at once.
   */
  .post("/api/rooms", rateLimit("CREATE_LIMITER", "room"), async (c) => {
    const env = c.env, req = c.req.raw;
    const body = (await readJson(req)) as { invite?: unknown } | null;
    let owner: { me: Player; targets: Awaited<ReturnType<typeof inviteTargets>> } | null = null;
    if (body?.invite !== undefined) {
      const me = await requirePlayer(env, req);
      if (me instanceof Response) return me;
      const blocked = await limited(env.CREATE_LIMITER, me.id, "invite");
      if (blocked) return blocked;
      owner = { me, targets: await inviteTargets(env, me, body.invite) };
    }
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = randomCode();
      const stub = await getServerByName(env.Room, code);
      if (!(await stub.create(code, owner?.me.id, owner?.targets))) continue;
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
