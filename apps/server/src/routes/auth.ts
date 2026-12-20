// Accounts: Google sign-in, linked providers, sign-out.
import { Hono } from "hono";
import { linkedProviders, signOut } from "../auth";
import { googleCallback, googleEnabled, googleStart } from "../google";
import { type AppEnv, ctxOf, error, json, mayCreate, notFound, progressSecret, readJson } from "../http";
import { limit } from "../limits";
import { player } from "../middleware";
import { validEndpoint } from "../push";
import { TOO_MANY, ensurePlayer, readToken } from "../social";

// Every path under /api/auth/google/ (no player needed; 404 while Google isn't configured), then the rest of
// /api/auth/ and /api/account (a player first, so an unknown path without a token is a 401).
// `:rest{.*}`, not `/*`: Hono's `/x/*` also matches `/x` itself, which isn't under the prefix.
const GOOGLE = "/api/auth/google/:rest{.*}";

export const auth = new Hono<AppEnv>()
  .use(GOOGLE, async (c, next) => (googleEnabled(c.env) ? next() : notFound()))
  // Google sends the browser back here: a plain page load, so no token header.
  .get("/api/auth/google/callback", (c) => googleCallback(c.env, c.req.raw, new URL(c.req.url), ctxOf(c)))
  .post("/api/auth/google/start", limit("auth"), async (c) => {
    const token = readToken(c.req.raw);
    if (!token) return error(401, "Missing player token.");
    // Signing in saves to the player this device has.
    const me = c.var.player !== undefined ? c.var.player : await ensurePlayer(c.env.DB, token, mayCreate(c.env, c.req.raw));
    if (!me) return error(429, TOO_MANY);
    // The sign-in's state cookie is signed with the same secret as progress tokens.
    const secret = progressSecret(c.env, "Sign-in");
    if (secret instanceof Response) return secret;
    const { url: to, cookie } = await googleStart(c.env, c.req.raw, token, secret);
    return new Response(JSON.stringify({ url: to }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "set-cookie": cookie } });
  })
  .all(GOOGLE, () => notFound())
  .use("/api/auth/:rest{.*}", player)
  .use("/api/account", player)
  .get("/api/account", async (c) => json({ providers: await linkedProviders(c.env.DB, c.var.player), available: googleEnabled(c.env) ? ["google"] : [] }))
  .post("/api/auth/signout", limit("auth"), async (c) => {
    const me = c.var.player;
    // Signing out of a player nothing can sign back into would lose it for good.
    if ((await linkedProviders(c.env.DB, me)).length === 0) return error(400, "Save your progress first, or you'd lose this player.");
    // This browser's push subscription belongs to the player leaving it.
    const body = (await readJson(c.req.raw)) as { endpoint?: unknown } | null;
    await signOut(c.env.DB, readToken(c.req.raw)!, validEndpoint(c.env, body?.endpoint) ? { playerId: me.id, endpoint: body.endpoint } : undefined);
    return json({ ok: true });
  });
