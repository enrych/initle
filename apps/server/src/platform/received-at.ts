import { createMiddleware } from "hono/factory";

/** `receivedAt`: when the Worker got the request (stampReceivedAt). */
export type ReceivedAtVariables = { receivedAt: number };

/**
 * Stamps when the Worker got the request. Set before the rate limit, whose lookups take time: an entry sent inside its
 * game's time counts however long the server then takes over it.
 */
export const stampReceivedAt = createMiddleware<{ Variables: ReceivedAtVariables }>(async (c, next) => {
  c.set("receivedAt", Date.now());
  await next();
});
