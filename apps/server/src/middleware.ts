import { createMiddleware } from "hono/factory";
import { type AppEnv, requirePlayer } from "./http";
import type { Player } from "./social";

/** Needs a player token: sets `player` on the context, or answers 401 (no token, or over the new-account backstop). */
export const player = createMiddleware<AppEnv & { Variables: { player: Player } }>(async (c, next) => {
  const me = await requirePlayer(c.env, c.req.raw);
  if (me instanceof Response) return me;
  c.set("player", me);
  await next();
});
