/** What to tell the player about a failed call: the error's own message, else the fallback. */
export function errorMessage(error: unknown, fallback = ""): string {
  return (error as Error).message || fallback;
}
