// A streak counts the consecutive dates on which a player played the Daily, each date on the player's own calendar.
import { dayDate } from "@initle/core";
import { QueryBuilder, and, dailyGames, eq, exists, isNotNull, isNull, lt, or, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/**
 * The statement that moves a player's streak on for having played the Daily of `day`, run in the batch that ends
 * their game of it: one longer when they played the day before, else back to 1. Only a game that has ended counts,
 * whatever it found. A date counts once, however often this runs for it, and an earlier date than the last one
 * played (a player who flew west) changes nothing. `now` is when the game ended: the hourly job ends a left game at its
 * clock's end, which can be before the player was last seen.
 */
export function streakAfterPlaying(orm: Database, playerId: number, day: number, now: number) {
  const date = dayDate(day);
  const endedGame = new QueryBuilder()
    .select({ one: sql`1` })
    .from(dailyGames)
    .where(and(eq(dailyGames.player_id, players.id), eq(dailyGames.daily_date, date), isNotNull(dailyGames.ended_at)));
  const isDateNotCounted = or(isNull(players.last_daily_date), lt(players.last_daily_date, date));
  const streak = sql<number>`CASE WHEN ${players.last_daily_date} = ${dayDate(day - 1)} THEN ${players.current_streak} + 1 ELSE 1 END`;
  return orm
    .update(players)
    .set({ current_streak: streak, best_streak: sql`MAX(${players.best_streak}, ${streak})`, last_daily_date: date, last_seen_at: sql`MAX(${players.last_seen_at}, ${now})` })
    .where(and(eq(players.id, playerId), isDateNotCounted, exists(endedGame)));
}

export const STREAKS = {
  /** The player's streak as stored: a list of 1 row. */
  of: (orm: Database, playerId: number) =>
    orm.select({ current_streak: players.current_streak, best_streak: players.best_streak, last_daily_date: players.last_daily_date }).from(players).where(eq(players.id, playerId)),
};
