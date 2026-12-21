// Web Push subscriptions (room invites). Everything but the public key needs a player first.
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { readJson } from "../platform/request";
import { error, json } from "../platform/responses";
import { type PlayerEnv, limit, player } from "../players/resolve-player";
import { deleteSubscription, parseSubscription, saveSubscription } from "./push";

export const push = new Hono<PlayerEnv>()
  .onError(respondToError)
  // Public (it's in every subscription anyway): the page checks it before a guest has a profile.
  .get("/api/push/key", (c) => json({ key: c.env.VAPID_PUBLIC_KEY || null }))
  .use("/api/push*", player)
  .post("/api/push", limit("push"), async (c) => {
    const sub = parseSubscription(c.env, await readJson(c.req.raw));
    if (!sub) return error(400, "Bad push subscription.");
    await saveSubscription(c.env.DB, c.var.player!.id, sub);
    return json({ ok: true });
  })
  .delete("/api/push", limit("push"), async (c) => {
    const body = (await readJson(c.req.raw)) as { endpoint?: unknown } | null;
    if (typeof body?.endpoint !== "string") return error(400, "Missing endpoint.");
    await deleteSubscription(c.env.DB, c.var.player!.id, body.endpoint);
    return json({ ok: true });
  });
