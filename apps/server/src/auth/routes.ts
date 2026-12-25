// Accounts: Google sign-in, linked providers, sign-out.
import { type AccountStatus } from "@initle/core";
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { requireProgressSecret } from "../platform/progress-secret";
import { z } from "zod";
import { parseBody, readOptionalJson } from "../platform/request";
import { ctxOf, error, json, notFound } from "../platform/responses";
import { validEndpoint } from "../push/push";
import { Endpoint } from "../push/requests";
import { tooManyPlayersError } from "../players/players";
import { type PlayerEnv, limit, player, requireToken, resolvePlayer } from "../players/resolve-player";
import { googleCallback, googleCancel, googleConfirm, googleEnabled, googlePending, googleStart } from "./google";
import { linkedProviders, signOut } from "./sign-in";

/**
 * Every path under /api/auth/google/ (no player needed; 404 while Google isn't configured), then the rest of
 * /api/auth/ and /api/account (a player first, so an unknown path without a token is a 401).
 * `:rest{.*}`, not `/*`: Hono's `/x/*` also matches `/x` itself, which isn't under the prefix.
 */
const GOOGLE = "/api/auth/google/:rest{.*}";

/** Sign-out names this browser's push subscription, if it has one, so it goes with the player. */
const SignOutRequest = z.object({ endpoint: Endpoint.optional() }).strict();

/** GETs that write or read right after a write without a bookmark: the Google callback, then /api/account. */
export const AUTH_PRIMARY_ONLY = /^\/api\/(auth\/|account$)/;

export const auth = new Hono<PlayerEnv>()
  .onError(respondToError)
  .use(GOOGLE, async (c, next) => (googleEnabled(c.env) ? next() : notFound()))
  // Google sends the browser back here: a plain page load, so no token header.
  .get("/api/auth/google/callback", (c) => googleCallback(c.env, c.req.raw, new URL(c.req.url), ctxOf(c)))
  .post("/api/auth/google/start", limit("auth"), async (c) => {
    const token = requireToken(c.req.raw);
    // Signing in saves to the player this device has.
    const me = await resolvePlayer(c.env, c.req.raw, c.var.player);
    if (!me) throw tooManyPlayersError();
    // The sign-in's state cookie is signed with the same secret as progress tokens.
    const secret = requireProgressSecret(c.env, "Sign-in");
    const { url, cookie } = await googleStart(c.env, c.req.raw, token, secret);
    return json({ url }, 200, { "set-cookie": cookie });
  })
  // Back from Google with a merge to confirm (google.ts): what the player is asked, then their answer.
  .get("/api/auth/google/pending", async (c) => json(await googlePending(c.env, c.req.raw, requireToken(c.req.raw))))
  .post("/api/auth/google/confirm", limit("auth"), (c) => googleConfirm(c.env, c.req.raw, requireToken(c.req.raw), ctxOf(c)))
  .post("/api/auth/google/cancel", (c) => googleCancel(c.env, c.req.raw, requireToken(c.req.raw)))
  .all(GOOGLE, () => notFound())
  .use("/api/auth/:rest{.*}", player)
  .use("/api/account", player)
  .get("/api/account", async (c) => {
    const status: AccountStatus = { providers: await linkedProviders(c.env.DB, c.var.player!), available: googleEnabled(c.env) ? ["google"] : [] };
    return json(status);
  })
  .post("/api/auth/signout", limit("auth"), async (c) => {
    const me = c.var.player!;
    // Signing out of a player nothing can sign back into would lose it for good.
    if ((await linkedProviders(c.env.DB, me)).length === 0) return error(400, "Save your progress first, or you'd lose this player.");
    // This browser's push subscription belongs to the player leaving it.
    const { endpoint } = parseBody(SignOutRequest, await readOptionalJson(c.req.raw), { other: "Bad request." });
    const push = validEndpoint(c.env, endpoint) ? { playerId: me.id, endpoint } : undefined;
    await signOut(c.env.DB, requireToken(c.req.raw), push);
    return json({ ok: true });
  });
