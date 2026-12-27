import { ROOM_CODE_RE } from "@initle/core";
import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { AUTH_PRIMARY_ONLY, auth } from "./auth/routes";
import { daily } from "./daily/routes";
import { feedback } from "./feedback/routes";
import { d1Session } from "./platform/d1-session";
import { respondToError } from "./platform/errors";
import { maintenance, writesPaused } from "./platform/maintenance";
import { TOO_FAST, allowed } from "./platform/rate-limits";
import { requestIp } from "./platform/request";
import { error, json, notFound } from "./platform/responses";
import { today } from "./platform/time-zones";
import { players } from "./players/routes";
import { push } from "./push/routes";
import { type ReminderMessage, deliverReminders, queueReminders } from "./reminders/reminders";
import { rooms } from "./rooms/routes";
import { CONNECT_LIMITS, socketRole } from "./rooms/socket-role";

export { Room } from "./rooms/room";

const ROOM_PATH = "/parties/room/";

const api = new Hono<{ Bindings: Env }>()
  .use(maintenance)
  .use(d1Session(AUTH_PRIMARY_ONLY))
  .route("/", rooms)
  .route("/", daily)
  .route("/", players)
  .route("/", auth)
  .route("/", push)
  .route("/", feedback)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError(respondToError);

async function routeRoomSocket(req: Request, env: Env, pathname: string): Promise<Response> {
  // partyserver answers 400 for unknown namespaces (a retired one, say). Only Room exists.
  if (!pathname.startsWith(ROOM_PATH)) return new Response("Not found", { status: 404 });
  const res = await routePartykitRequest(req, env, {
    // Before the Room is reached: a script walking the room codes is stopped here, whether or not a code is a room's.
    onBeforeConnect: async (connect, lobby) => {
      if (!ROOM_CODE_RE.test(lobby.name)) return new Response("Invalid room code", { status: 400 });
      if (!(await allowed(env, CONNECT_LIMITS[socketRole(connect)], { ip: requestIp(connect) }))) return error(429, TOO_FAST);
    },
  });
  return res ?? new Response("Not found", { status: 404 });
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/parties/")) return routeRoomSocket(req, env, pathname);
    if (pathname.startsWith("/api/")) return api.fetch(req, env, ctx);
    return env.ASSETS.fetch(req);
  },

  // The hourly Cron Trigger (wrangler.jsonc).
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
