import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { type AppEnv, CODE_RE, d1Session, error, errorText, json, notFound, today } from "./http";
import { pickAhead } from "./content";
import { InviteError } from "./invites";
import { maintenance, writesPaused } from "./maintenance";
import { auth } from "./routes/auth";
import { daily } from "./routes/daily";
import { invites } from "./routes/invites";
import { push } from "./routes/push";
import { rooms } from "./routes/rooms";
import { social } from "./routes/social";
import { solo } from "./routes/solo";

export { Room } from "./room";

const api = new Hono<AppEnv>()
  .use(maintenance)
  .use(d1Session)
  .route("/", rooms)
  .route("/", daily)
  .route("/", solo)
  .route("/", social)
  .route("/", auth)
  .route("/", push)
  .route("/", invites)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError((e, c) => {
    if (e instanceof InviteError) return error(e.status, e.message);
    // Every 500 logs its cause: the stack (and the error's own cause), not just "[Error: ...]".
    console.error(`500 ${c.req.method} ${c.req.path}:`, errorText(e));
    return error(500, "Something went wrong.");
  });

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (pathname.startsWith("/parties/")) {
      // partyserver answers 400 for unknown namespaces (the retired Hub, say). Only Room exists.
      if (!pathname.startsWith("/parties/room/")) return new Response("Not found", { status: 404 });
      const res = await routePartykitRequest(req, env, {
        onBeforeConnect: (_req, lobby) => {
          if (!CODE_RE.test(lobby.name)) return new Response("Invalid room code", { status: 400 });
        },
      });
      return res ?? new Response("Not found", { status: 404 });
    }

    if (pathname.startsWith("/api/")) return api.fetch(req, env, ctx);

    return env.ASSETS.fetch(req);
  },

  // The Cron Trigger (wrangler.jsonc): keep the next Dailies picked, so requests only read.
  async scheduled(_controller, env) {
    // Writes paused (the database is being copied): skip; 2 dates are kept ahead, so the next run catches up.
    if (writesPaused(env)) return console.warn("Writes are paused: not picking Dailies this run");
    try {
      await pickAhead(env.DB);
    } catch (e) {
      console.error("Picking the next Dailies failed:", errorText(e));
      throw e;
    }
  },
} satisfies ExportedHandler<Env>;
