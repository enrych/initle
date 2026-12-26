import { HttpError } from "../platform/errors";

/**
 * The secret that signs a sign-in's cookies (its state, a merge waiting for a yes), or a 503 when the Worker has
 * none: fail closed and loudly rather than start a sign-in that can't come back.
 */
export function requireSignInSecret(env: Pick<Env, "PROGRESS_SECRET">): string {
  if (env.PROGRESS_SECRET) return env.PROGRESS_SECRET;
  console.error("PROGRESS_SECRET is not set: sign-in is unavailable. Add it with `wrangler secret put PROGRESS_SECRET`.");
  throw new HttpError(503, "Sign-in is unavailable right now. Try again soon.");
}
