import { ROOM_CODE_RE } from "@initle/core";
import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { AUTH_PRIMARY_ONLY, auth } from "./auth/routes";
import { findSharedResultLink, serveSharedResultPage } from "./daily/result-page";
import { daily } from "./daily/routes";
import { feedback } from "./feedback/routes";
import { names } from "./names/routes";
import { d1Session } from "./platform/d1-session";
import { respondToError } from "./platform/errors";
import { maintenance, writesPaused } from "./platform/maintenance";
import { limitRequestByIp } from "./platform/rate-limits";
import { json, notFound } from "./platform/responses";
import { today } from "./platform/time-zones";
import { sendPlayerToken } from "./players/resolve-player";
import { players } from "./players/routes";
import { push } from "./push/routes";
import { type ReminderMessage, deliverReminders, queueReminders } from "./reminders/reminders";
import { reminderCard } from "./reminders/routes";
import { rooms } from "./rooms/routes";
import { solo } from "./solo/routes";

export { InviteInbox } from "./rooms/invite-inbox";
export { Room } from "./rooms/room";

const ROOM_PATH = "/parties/room/";

const api = new Hono<{ Bindings: Env }>()
  .use(maintenance)
  .use(d1Session(AUTH_PRIMARY_ONLY))
  .use(sendPlayerToken)
  .route("/", rooms)
  .route("/", daily)
  .route("/", solo)
  .route("/", names)
  .route("/", players)
  .route("/", auth)
  .route("/", push)
  .route("/", reminderCard)
  .route("/", feedback)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError(respondToError);

const noSuchSocket = () => new Response("Not found", { status: 404 });

async function routeRoomSocket(req: Request, env: Env, pathname: string): Promise<Response> {
  // partyserver answers 400 for unknown namespaces (a retired one, say). Only Room exists.
  if (!pathname.startsWith(ROOM_PATH)) return noSuchSocket();
  const res = await routePartykitRequest(req, env, {
    // Before the Room is reached: a script walking the room codes is stopped here, whether or not a code is a room's.
    onBeforeConnect: (connect, lobby) => {
      if (!ROOM_CODE_RE.test(lobby.name)) return new Response("Invalid room code", { status: 400 });
      return limitRequestByIp(env, "room-lookup", connect);
    },
    // A Room takes sockets, and calls from this Worker: plain HTTP would wake one for any name, room or not.
    onBeforeRequest: noSuchSocket,
  });
  return res ?? noSuchSocket();
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/parties/")) return routeRoomSocket(req, env, url.pathname);
    if (url.pathname.startsWith("/api/")) return api.fetch(req, env, ctx);
    const sharedResult = findSharedResultLink(url);
    if (sharedResult) return serveSharedResultPage(req, env.ASSETS, sharedResult);
    return env.ASSETS.fetch(req);
  },

  // The hourly Cron Trigger (wrangler.jsonc): the streak reminders of the zones where it's evening now.
  async scheduled(controller, env) {
    // Writes paused (the database is being copied): skip; the reminders of this hour's zones aren't sent.
    if (writesPaused(env)) return console.warn("Writes are paused: not queueing streak reminders this run");
    await queueReminders(env, controller.scheduledTime);
  },

  // The reminders queue's consumer: sends the pushes the scheduled job queued.
  async queue(batch, env) {
    await deliverReminders(env, batch);
  },
} satisfies ExportedHandler<Env, ReminderMessage>;
