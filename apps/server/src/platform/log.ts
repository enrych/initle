// The one way an error reaches the logs. A caught error is never passed to console itself: console prints the error's
// message, and a failed query's holds its parameters (a player's email, name, photo URL, token hash).
import { DrizzleQueryError } from "@initle/db";

/** Log a failure the request or job carries on from. */
export function logFailure(what: string, e: unknown): void {
  console.error(`${what}:`, errorText(e));
}

/** Log a failure of something the request does without: an outside service that didn't answer, a limiter that fails open. */
export function logWarning(what: string, e: unknown): void {
  console.warn(`${what}:`, errorText(e));
}

/**
 * An error as one log string: its stack (wrangler prints a bare Error as just "[Error: message]"), and its cause's.
 * A failed query is its statement, never its parameters.
 */
function errorText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const own = e instanceof DrizzleQueryError ? failedQueryText(e) : (e.stack ?? `${e.name}: ${e.message}`);
  return e.cause === undefined ? own : `${own}\nCaused by: ${errorText(e.cause)}`;
}

/**
 * Drizzle's message ends with the statement's parameters, and the stack starts with the message: the statement (which
 * holds placeholders only) and the stack's frames are printed instead. A stack in any other shape is left out.
 */
function failedQueryText(e: DrizzleQueryError): string {
  const stackHeader = `${e.name}: ${e.message}`;
  const stackFrames = e.stack?.startsWith(stackHeader) ? e.stack.slice(stackHeader.length) : "";
  return `Failed query: ${e.query}${stackFrames}`;
}
