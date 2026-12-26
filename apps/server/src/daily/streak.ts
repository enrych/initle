// A streak counts the consecutive dates on which a player played the Daily, each date on the player's own calendar.
// TODO(#192): the Daily runs streakAfterPlaying in the batch that ends a player's game.
import { dayDate } from "@initle/core";
import { and, eq, isNull, lt, or, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/**
 * The statement that moves a player's streak on for having played the Daily of `day`: one longer when they played
 * the day before, else back to 1. A date counts once, however often this runs for it, and an earlier date than the
 * last one played (a player who flew west) changes nothing.
 */
export function streakAfterPlaying(orm: Database, playerId: number, day: number, now: number) {
  const date = dayDate(day);
  const isDateNotCounted = or(isNull(players.last_played_date), lt(players.last_played_date, date));
  const streak = sql<number>`CASE WHEN ${players.last_played_date} = ${dayDate(day - 1)} THEN ${players.cur_streak} + 1 ELSE 1 END`;
  return orm
    .update(players)
    .set({ cur_streak: streak, best_streak: sql`MAX(${players.best_streak}, ${streak})`, last_played_date: date, last_seen_at: now })
    .where(and(eq(players.id, playerId), isDateNotCounted));
}
