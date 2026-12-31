// A streak counts the consecutive dates on which a player started the Daily, each date on the player's own calendar,
// as their daily_games make it: nothing about a streak is stored.
import { dayDate, localDay } from "@initle/core";
import { type SQL, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/**
 * A player's games as a streak: `lastRun`, the consecutive dates up to the last one played; `best`, the longest such
 * run; `lastDailyDate`, the last date played, null before the first.
 */
export type StreakRecord = { lastRun: number; best: number; lastDailyDate: string | null };

const NO_STREAK: StreakRecord = { lastRun: 0, best: 0, lastDailyDate: null };

/**
 * One row per player of `playerIds` (a subquery, or a list in brackets) who has played: player_id, last_run, best and
 * last_daily_date. A run is a set of dates whose julian day less their place in the player's dates is the same. Reads
 * every game of those players: about a row a day each.
 */
export function streaksOf(playerIds: SQL): SQL {
  return sql`(SELECT player_id, last_date AS last_daily_date, length AS last_run, best FROM (
      SELECT player_id, last_date, length, MAX(length) OVER (PARTITION BY player_id) AS best,
        ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY last_date DESC) AS place
      FROM (
        SELECT player_id, MAX(daily_date) AS last_date, COUNT(*) AS length FROM (
          SELECT player_id, daily_date, julianday(daily_date) - ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY daily_date) AS run
          FROM daily_games WHERE player_id IN ${playerIds}
        ) GROUP BY player_id, run
      )
    ) WHERE place = 1)`;
}

/** The streak columns of a query that joins streaksOf as `alias`: null for a player who never played. */
export const streakColumnsOf = (alias: string) => ({
  last_run: sql<number | null>`${sql.raw(alias)}.last_run`.as("last_run"),
  best: sql<number | null>`${sql.raw(alias)}.best`.as("best"),
  last_daily_date: sql<string | null>`${sql.raw(alias)}.last_daily_date`.as("last_daily_date"),
});

export type StreakColumns = { last_run: number | null; best: number | null; last_daily_date: string | null };

/** The streak a query's row with streakColumnsOf holds. */
export const streakRecordOf = (row: StreakColumns): StreakRecord =>
  row.last_daily_date === null ? NO_STREAK : { lastRun: row.last_run ?? 0, best: row.best ?? 0, lastDailyDate: row.last_daily_date };

/** The player's streak: a list of 0 rows (never played) or 1. */
const readStreak = (orm: Database, playerId: number) =>
  orm.all<{ last_run: number; best: number; last_daily_date: string }>(sql`SELECT last_run, best, last_daily_date FROM ${streaksOf(sql`(${playerId})`)}`);

/** The player's streak, read alone. */
export async function loadStreak(orm: Database, playerId: number): Promise<StreakRecord> {
  const [row] = await readStreak(orm, playerId);
  return row ? streakRecordOf(row) : NO_STREAK;
}

/** The streak as it stands on day `today` (the player's own): it survives until the day after its last date ends. */
export function liveStreak(streak: StreakRecord, today: number): number {
  return streak.lastDailyDate !== null && streak.lastDailyDate >= dayDate(today - 1) ? streak.lastRun : 0;
}

/** The streak as it stands at `now` on the player's own date (their zone, not the viewer's). */
export const streakOnOwnDate = (streak: StreakRecord, zone: string | null, now: number) => liveStreak(streak, localDay(zone, now));
