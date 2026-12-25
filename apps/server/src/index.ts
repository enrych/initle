import { ROOM_CODE_RE } from "@initle/core";
import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { AUTH_PRIMARY_ONLY, auth } from "./auth/routes";
import { fillInitials, numberAtBar } from "./catalogue/jobs";
import { compactAfterDays, compactDailyResults } from "./daily/compact";
import { daily } from "./daily/routes";
import { pickAhead } from "./daily/schedule";
import { feedback } from "./feedback/routes";
import { d1Session } from "./platform/d1-session";
import { respondToError } from "./platform/errors";
import { logFailure } from "./platform/log";
import { maintenance, writesPaused } from "./platform/maintenance";
import { json, notFound } from "./platform/responses";
import { today } from "./platform/time-zones";
import { players } from "./players/routes";
import { push } from "./push/routes";
import { type ReminderMessage, deliverReminders, queueReminders } from "./reminders/reminders";
import { rooms } from "./rooms/routes";
import { solo } from "./solo/routes";

export { Room } from "./rooms/room";

const ROOM_PATH = "/parties/room/";

const api = new Hono<{ Bindings: Env }>()
  .use(maintenance)
  .use(d1Session(AUTH_PRIMARY_ONLY))
  .route("/", rooms)
  .route("/", daily)
  .route("/", solo)
  .route("/", players)
  .route("/", auth)
  .route("/", push)
  .route("/", feedback)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError(respondToError);

/**
 * The hourly job, in order: keep the next Dailies picked (so requests only read), fill titles' initials, number the
 * titles a lowered bar let in, queue the streak reminders of the zones where it's evening now, compact old games.
 * One failing doesn't stop the others.
 */
const HOURLY_JOBS: { name: string; run: (env: Env, at: number) => Promise<unknown> }[] = [
  { name: "Picking the next Dailies", run: (env) => pickAhead(env.DB) },
  { name: "Filling titles' initials", run: (env) => fillInitials(env.DB) },
  { name: "Numbering titles a lowered bar let in", run: (env) => numberAtBar(env.DB) },
  { name: "Queueing streak reminders", run: (env, at) => queueReminders(env, at) },
  { name: "Compacting old Daily games", run: (env, at) => compactDailyResults(env.DB, at, compactAfterDays(env)) },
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

async function routeRoomSocket(req: Request, env: Env, pathname: string): Promise<Response> {
  // partyserver answers 400 for unknown namespaces (a retired one, say). Only Room exists.
  if (!pathname.startsWith(ROOM_PATH)) return new Response("Not found", { status: 404 });
  const res = await routePartykitRequest(req, env, {
    onBeforeConnect: (_req, lobby) => {
      if (!ROOM_CODE_RE.test(lobby.name)) return new Response("Invalid room code", { status: 400 });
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
    // Writes paused (the database is being copied): skip; 2 dates are kept ahead, so the next run catches up.
    if (writesPaused(env)) return console.warn("Writes are paused: not picking Dailies, reminding or compacting this run");
    await runHourlyJobs(env, controller.scheduledTime);
  },

  // The reminders queue's consumer: sends the pushes the scheduled job queued.
  async queue(batch, env) {
    await deliverReminders(env, batch);
  },
} satisfies ExportedHandler<Env, ReminderMessage>;
