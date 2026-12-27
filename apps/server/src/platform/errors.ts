import type { ApiErrorBody, ApiErrorCode } from "@initle/core";
import type { Context } from "hono";
import { routePath } from "hono/route";
import { logFailure } from "./log";
import { error, json } from "./responses";

/** A failure the caller should see: its status, message and code (when a client reacts to it) become the response. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: ApiErrorCode,
  ) {
    super(message);
  }
}

/** The one error handler of every route: an HttpError as its response, anything else a logged 500. */
export function respondToError(e: Error, c: Context): Response {
  if (e instanceof HttpError) return json(errorBody(e), e.status);
  // Named by the pattern of the route that threw (/api/players/:code), not the request's path, which carries friend
  // codes and invite ids.
  logFailure(`500 ${c.req.method} ${routePath(c)}`, e);
  return error(500, "Something went wrong.");
}

function errorBody(e: HttpError): ApiErrorBody {
  return e.code ? { error: e.message, code: e.code } : { error: e.message };
}
