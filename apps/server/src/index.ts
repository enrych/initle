import { Hono } from "hono";
import { routePartykitRequest } from "partyserver";
import { type AppEnv, CODE_RE, error, json, notFound, today } from "./http";
import { InviteError } from "./invites";
import { auth } from "./routes/auth";
import { daily } from "./routes/daily";
import { invites } from "./routes/invites";
import { push } from "./routes/push";
import { rooms } from "./routes/rooms";
import { social } from "./routes/social";
import { solo } from "./routes/solo";

export { Room } from "./room";

// Routes match the path exactly as sent (Hono would percent-decode it first).
const api = new Hono<AppEnv>({ getPath: (req) => new URL(req.url).pathname })
  .route("/", rooms)
  .route("/", daily)
  .route("/", solo)
  .route("/", social)
  .route("/", auth)
  .route("/", push)
  .route("/", invites)
  .all("/api/health", () => json({ ok: true, day: today() }))
  .notFound(() => notFound())
  .onError((e) => {
    if (e instanceof InviteError) return error(e.status, e.message);
    console.error(e);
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

    // Hono answers HEAD with its GET route; here HEAD has no routes (only /api/health takes any method), so route
    // it as a method nothing is registered for.
    if (pathname.startsWith("/api/")) return api.fetch(req.method === "HEAD" ? new Request(req, { method: "OPTIONS" }) : req, env, ctx);

    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
