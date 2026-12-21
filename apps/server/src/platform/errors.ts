import type { Context } from "hono";
import { errorText } from "./log";
import { error } from "./responses";

/** A failure the caller should see: its status and message become the response (respondToError). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The one error handler of every route: an HttpError as its response, anything else a logged 500. */
export function respondToError(e: Error, c: Pick<Context, "req">): Response {
  if (e instanceof HttpError) return error(e.status, e.message);
  // Every 500 logs its cause: the stack (and the error's own cause), not just "[Error: ...]".
  console.error(`500 ${c.req.method} ${c.req.path}:`, errorText(e));
  return error(500, "Something went wrong.");
}
