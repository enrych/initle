// Accounts: Google sign-in, linked providers, sign-out.
import { type AccountStatus } from "@initle/core";
import { Hono } from "hono";
import { respondToError } from "../platform/errors";
import { z } from "zod";
import { BAD_REQUEST, parseBody, readOptionalJson } from "../platform/request";
import { ctxOf, error, json, notFound } from "../platform/responses";
import { deleteSubscription, validEndpoint } from "../push/push";
import { Endpoint } from "../push/requests";
import { type PlayerEnv, limit, player, requirePlayer } from "../players/resolve-player";
import { googleCallback, googleCancel, googleConfirm, googleEnabled, googleFinish, googlePending, googleStart } from "./google";
import { linkedProviders } from "./sign-in";
import { requireSignInSecret } from "./sign-in-secret";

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
    // Signing in saves to the player this device has.
    const me = await requirePlayer(c);
    const secret = requireSignInSecret(c.env);
    const { url, cookie } = await googleStart(c.env, c.req.raw, me.account_id, secret);
    return json({ url }, 200, { "set-cookie": cookie });
  })
  // Back from Google signed in: the page takes the token of the player it now is.
  .post("/api/auth/google/finish", (c) => googleFinish(c.env, c.req.raw))
  // Back from Google with a merge to confirm (google.ts): what the player is asked, then their answer.
  .get("/api/auth/google/pending", player, async (c) => json(await googlePending(c.env, c.req.raw, c.var.player)))
  .post("/api/auth/google/confirm", limit("auth"), player, (c) => googleConfirm(c.env, c.req.raw, c.var.player, ctxOf(c)))
  .post("/api/auth/google/cancel", player, (c) => googleCancel(c.env, c.req.raw, c.var.player))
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
    const { endpoint } = parseBody(SignOutRequest, await readOptionalJson(c.req.raw), BAD_REQUEST);
    if (validEndpoint(c.env, endpoint)) await deleteSubscription(c.env.DB, me.id, endpoint);
    return json({ ok: true });
  });
