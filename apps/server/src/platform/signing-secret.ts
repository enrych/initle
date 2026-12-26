import { HttpError } from "./errors";

/**
 * The secret that signs what the Worker hands a browser and trusts back only unchanged (a sign-in's cookies, a Solo
 * game), or a 503 when the Worker has none: `feature` fails closed and loudly rather than hand out what it couldn't
 * check later.
 */
export function requireSigningSecret(env: Pick<Env, "PROGRESS_SECRET">, feature: string): string {
  if (env.PROGRESS_SECRET) return env.PROGRESS_SECRET;
  console.error(`PROGRESS_SECRET is not set: ${feature} is unavailable. Add it with \`wrangler secret put PROGRESS_SECRET\`.`);
  throw new HttpError(503, `${feature} is unavailable right now. Try again soon.`);
}
