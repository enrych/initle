import { HttpError } from "./errors";

/**
 * The signing secret of progress tokens (and sign-in state), or a 503 for `mode` ("Daily", "Solo", "Sign-in") when
 * the Worker has none. No secret means no way to keep progress: fail closed and loudly rather than let every guess
 * restart the puzzle.
 */
export function requireProgressSecret(env: Pick<Env, "PROGRESS_SECRET">, mode: string): string {
  if (env.PROGRESS_SECRET) return env.PROGRESS_SECRET;
  console.error(`PROGRESS_SECRET is not set: ${mode} is unavailable. Add it with \`wrangler secret put PROGRESS_SECRET\`.`);
  throw new HttpError(503, `${mode} is unavailable right now. Try again soon.`);
}
