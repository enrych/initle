// A player's time zone decides the date of their Daily, so a change of zone waits for the player's date to end: a
// request in another zone records it as pending, and it takes over once the date it was asked on has ended under both
// the stored zone and the new one. The dates a player plays stay in order, then: switching zones opens no date twice,
// none behind the last, none ahead of its turn. A traveller plays on their old zone's dates until then.
import { dayDate, localDay } from "@initle/core";
import { and, eq, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import type { Player } from "./player";

/** The zone columns of a player as stored. */
export type PlayerZones = Pick<Player, "time_zone" | "pending_time_zone" | "pending_time_zone_asked_on">;

/** The zone that decides the player's date at `now`: the pending one once its turn has come, else the stored one. */
export function zoneInEffect(zones: PlayerZones, now: number): string | null {
  if (zones.pending_time_zone === null || zones.pending_time_zone_asked_on === null) return zones.time_zone;
  const askedOn = zones.pending_time_zone_asked_on;
  const isPastAskedOn = (zone: string | null) => dayDate(localDay(zone, now)) > askedOn;
  return isPastAskedOn(zones.time_zone) && isPastAskedOn(zones.pending_time_zone) ? zones.pending_time_zone : zones.time_zone;
}

/**
 * The zones to store after a request in `requested` (null: it named none) at `now`. A first zone is stored as it is;
 * a pending zone whose turn has come becomes the stored one; another zone becomes pending, asked on the player's date
 * under the stored zone, unless it already is.
 */
export function zonesAfterRequest(zones: PlayerZones, requested: string | null, now: number): PlayerZones {
  if (zones.time_zone === null) return { time_zone: requested, pending_time_zone: null, pending_time_zone_asked_on: null };
  const stored = zoneInEffect(zones, now)!;
  const settled = stored === zones.time_zone ? zones : { time_zone: stored, pending_time_zone: null, pending_time_zone_asked_on: null };
  if (requested === null || requested === settled.pending_time_zone) return settled;
  if (requested === stored) return { time_zone: stored, pending_time_zone: null, pending_time_zone_asked_on: null };
  return { time_zone: stored, pending_time_zone: requested, pending_time_zone_asked_on: dayDate(localDay(stored, now)) };
}

/**
 * The statement that stores `after` for the player, only if their row still holds `before` (a request in another zone
 * at once changes nothing) and only if something changed: no row is written otherwise.
 */
export function saveZones(orm: Database, playerId: number, before: PlayerZones, after: PlayerZones) {
  const isChanged = (Object.keys(after) as (keyof PlayerZones)[]).some((column) => after[column] !== before[column]);
  const stillHolds = and(
    sql`${players.time_zone} IS ${before.time_zone}`,
    sql`${players.pending_time_zone} IS ${before.pending_time_zone}`,
    sql`${players.pending_time_zone_asked_on} IS ${before.pending_time_zone_asked_on}`,
  );
  return orm
    .update(players)
    .set(after)
    .where(and(eq(players.id, playerId), stillHolds, isChanged ? undefined : sql`FALSE`));
}
