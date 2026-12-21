/** An error as one log string: its stack (wrangler prints a bare Error as just "[Error: message]"), and its cause's. */
export function errorText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const own = e.stack ?? `${e.name}: ${e.message}`;
  return e.cause === undefined ? own : `${own}\nCaused by: ${errorText(e.cause)}`;
}

/** Log a failure the request or job carries on from. */
export function logFailure(what: string, e: unknown): void {
  console.error(`${what}:`, errorText(e));
}
