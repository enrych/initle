// Web Push subscriptions (room invites). Everything but the public key needs a player first.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { parseBody, readJson } from "../platform/request";
import { error, json } from "../platform/responses";
import { type PlayerEnv, limit, player } from "../players/resolve-player";
import { deleteSubscription, saveSubscription, toSubscription } from "./push";
import { SUBSCRIBE_INVALID, SubscribeRequest, UNSUBSCRIBE_INVALID, UnsubscribeRequest } from "./requests";

export const push = new Hono<PlayerEnv>()
  .onError(respondToError)
  // Public (it's in every subscription anyway): the page checks it before a guest has a profile.
  .get("/api/push/key", (c) => json({ key: c.env.VAPID_PUBLIC_KEY || null }))
  .use("/api/push*", player)
  .post("/api/push", limit("push"), async (c) => {
    const sub = toSubscription(c.env, parseBody(SubscribeRequest, await readJson(c.req.raw), SUBSCRIBE_INVALID));
    if (!sub) return error(400, "Bad push subscription.");
    await saveSubscription(c.env.DB, c.var.player!.id, sub);
    return json({ ok: true });
  })
  .delete("/api/push", limit("push"), async (c) => {
    const { endpoint } = parseBody(UnsubscribeRequest, await readJson(c.req.raw), UNSUBSCRIBE_INVALID);
    await deleteSubscription(c.env.DB, c.var.player!.id, endpoint);
    return json({ ok: true });
  });
