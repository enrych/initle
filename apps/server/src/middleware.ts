import { createMiddleware } from "hono/factory";
import { type AppEnv, limited, requirePlayer } from "./http";
import type { Player } from "./social";

/** Needs a player token: sets `player` on the context, or answers 401 (no token, or over the new-player limit). */
export const player = createMiddleware<AppEnv & { Variables: { player: Player } }>(async (c, next) => {
  const me = await requirePlayer(c.env, c.req.raw);
  if (me instanceof Response) return me;
  c.set("player", me);
  await next();
});

/** Per-IP rate limit under `scope` (limits keyed by player id run inside the handlers, after their own checks). */
export const rateLimit = (limiter: "CREATE_LIMITER" | "GUESS_LIMITER", scope: string) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const blocked = await limited(c.env[limiter], c.req.raw, scope);
    if (blocked) return blocked;
    await next();
  });
