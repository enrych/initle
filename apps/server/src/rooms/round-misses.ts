// The names a round's reveal lists as missed: the famous ones nobody in the room found.
import type { NamedEntity, OpenRound } from "@initle/core";
import { famousMissed } from "../names/famous-missed";
import { logWarning } from "../platform/log";
import { withTimeout } from "../platform/timeout";

/** How long a round's end waits for its misses: the reveal shows without them rather than keep the room waiting. */
export const MISSES_TIMEOUT_MS = 3_000;

/** The famous names nobody found in `round`; none when the index can't say in time, so a round always ends. */
export async function findRoundMisses(db: D1Database, round: OpenRound): Promise<NamedEntity[]> {
  const foundEntityIds = Object.values(round.finds).flatMap((finds) => finds.map((found) => found.entityId));
  try {
    return await withTimeout(famousMissed(db, round.initials, foundEntityIds), MISSES_TIMEOUT_MS, "A round's misses");
  } catch (e) {
    logWarning("A round ends without its misses", e);
    return [];
  }
}
