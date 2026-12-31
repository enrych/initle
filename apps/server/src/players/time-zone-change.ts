// A player's time zone decides the date of their Daily, so the stored zone moves to the one a request names only at a
// moment when both show the same date: a switch then neither opens a date again nor skips one. A traveller plays on
// the stored zone's dates until such a moment (from midnight in the zone ahead to midnight in the one behind); zones
// a day or more apart never share a date, so a player never switches between them.
import { localDay } from "@initle/core";
import { and, eq, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/** The zone to store after a request in `requested` (null: it named none) at `now`. A first zone is stored as it is. */
export function zoneAfterRequest(stored: string | null, requested: string | null, now: number): string | null {
  if (stored === null) return requested;
  if (requested === null || requested === stored) return stored;
  return localDay(stored, now) === localDay(requested, now) ? requested : stored;
}

/**
 * The statement that stores `after` as the player's zone, only if their row still holds `before` (a request in another
 * zone at once changes nothing) and only if it changed: no row is written otherwise.
 */
export function saveZone(orm: Database, playerId: number, before: string | null, after: string | null) {
  return orm
    .update(players)
    .set({ time_zone: after })
    .where(and(eq(players.id, playerId), sql`${players.time_zone} IS ${before}`, after === before ? sql`FALSE` : undefined));
}
