import { ROOM_CODE_RE } from "@initle/core";
import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { AUTH_PRIMARY_ONLY, auth } from "./auth/routes";
import { endLeftGames } from "./daily/daily";
import { daily } from "./daily/routes";
import { pickDailiesAhead } from "./daily/schedule";
import { feedback } from "./feedback/routes";
import { rebuildPlayableInitialsIfAsked } from "./names/playable-initials";
import { names } from "./names/routes";
import { pruneReviewQueue } from "./names/review-queue";
import { d1Session } from "./platform/d1-session";
import { respondToError } from "./platform/errors";
import { logFailure } from "./platform/log";
import { maintenance, writesPaused } from "./platform/maintenance";
import { limitRequestByIp } from "./platform/rate-limits";
import { json, notFound } from "./platform/responses";
import { today } from "./platform/time-zones";
import { sendPlayerToken } from "./players/resolve-player";
import { players } from "./players/routes";
import { push } from "./push/routes";
import { type ReminderMessage, deliverReminders, queueReminders } from "./reminders/reminders";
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
  .route("/", feedback)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError(respondToError);

/**
 * The hourly job, in order: the playable initials when a rebuild is asked for, then the next Dailies drawn from them (so
 * requests only read), the review queue's old one-offs, the Dailies left running (their dates count before reminders ask), then the streak reminders of the zones where it's evening
 * now. One failing doesn't stop the others.
 */
const HOURLY_JOBS: { name: string; run: (env: Env, at: number) => Promise<unknown> }[] = [
  { name: "Rebuilding the playable initials", run: (env, at) => rebuildPlayableInitialsIfAsked(env.DB, at) },
  { name: "Picking the next Dailies", run: (env, at) => pickDailiesAhead(env.DB, at) },
  { name: "Pruning the review queue", run: (env, at) => pruneReviewQueue(env.DB, at) },
  { name: "Ending left Dailies", run: (env, at) => endLeftGames(env, at) },
  { name: "Queueing streak reminders", run: (env, at) => queueReminders(env, at) },
];

async function runHourlyJobs(env: Env, at: number): Promise<void> {
  let firstFailure: unknown = null;
  for (const job of HOURLY_JOBS) {
    try {
      await job.run(env, at);
    } catch (e) {
      logFailure(`${job.name} failed`, e);
      firstFailure ??= e;
    }
  }
  if (firstFailure) throw firstFailure;
}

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
    const { pathname } = new URL(req.url);
    if (pathname.startsWith("/parties/")) return routeRoomSocket(req, env, pathname);
    if (pathname.startsWith("/api/")) return api.fetch(req, env, ctx);
    return env.ASSETS.fetch(req);
  },

  // The hourly Cron Trigger (wrangler.jsonc).
  async scheduled(controller, env) {
    // Writes paused (the database is being copied): skip. Dates are kept picked ahead, so the next run catches up;
    // the reminders of this hour's zones aren't sent.
    if (writesPaused(env)) return console.warn("Writes are paused: not picking Dailies, pruning the review queue or queueing streak reminders this run");
    await runHourlyJobs(env, controller.scheduledTime);
  },

  // The reminders queue's consumer: sends the pushes the scheduled job queued.
  async queue(batch, env) {
    await deliverReminders(env, batch);
  },
} satisfies ExportedHandler<Env, ReminderMessage>;
