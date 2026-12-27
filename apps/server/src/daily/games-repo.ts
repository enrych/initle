// Players' games of the Daily and the names found in them (daily_games, daily_finds).
import { dayDate } from "@initle/core";
import { QueryBuilder, and, dailies, dailyFinds, dailyGames, eq, isNull, lt, names, players, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/** A player's game of one Daily, by the Daily's number. */
export type GameKey = { playerId: number; day: number };

/** A name found, and the text the player typed for it. */
type TypedFind = { nameId: number; text: string };

const isGame = (t: typeof dailyGames | typeof dailyFinds, { playerId, day }: GameKey) => and(eq(t.player_id, playerId), eq(t.daily_date, dayDate(day)));

export const DAILY_GAMES = {
  /**
   * The Daily of the key's day with the player's game of it: a list of 0 rows (the date has no Daily yet) or 1, whose
   * game columns are null until the player starts.
   */
  withDaily: (orm: Database, key: GameKey) =>
    orm
      .select({ initials: dailies.initials, started_at: dailyGames.started_at, ended_at: dailyGames.ended_at })
      .from(dailies)
      .leftJoin(dailyGames, isGame(dailyGames, key))
      .where(eq(dailies.daily_date, dayDate(key.day))),
  /** The game, if it is started and not yet ended: a list of 0 or 1. */
  unfinished: (orm: Database, key: GameKey) =>
    orm
      .select({ started_at: dailyGames.started_at })
      .from(dailyGames)
      .where(and(isGame(dailyGames, key), isNull(dailyGames.ended_at))),
  /**
   * Starts the game at `at`, unless it was started before (one attempt, and a start again never restarts the clock),
   * and only while `zone` is the player's stored one: the zone that decided the key's date.
   */
  start: (orm: Database, key: GameKey, zone: string | null, at: number) =>
    orm
      .insert(dailyGames)
      .select(
        new QueryBuilder()
          .select({
            player_id: players.id,
            daily_date: sql`${dayDate(key.day)}`.as("daily_date"),
            started_at: sql`${at}`.as("started_at"),
            ended_at: sql`NULL`.as("ended_at"),
            names_found: sql`NULL`.as("names_found"),
          })
          .from(players)
          .where(and(eq(players.id, key.playerId), sql`${players.time_zone} IS ${zone}`)),
      )
      .onConflictDoNothing(),
  /** Ends the game at `at` with the count of its finds, unless it has ended: a game ends once. */
  end: (orm: Database, key: GameKey, at: number) =>
    orm
      .update(dailyGames)
      .set({ ended_at: at, names_found: sql`(${orm.select({ found: sql<number>`COUNT(*)` }).from(dailyFinds).where(isGame(dailyFinds, key))})` })
      .where(and(isGame(dailyGames, key), isNull(dailyGames.ended_at))),
  /**
   * Credits the game with a name found at `at`, as the player typed it, in one statement only while the game has not ended: an end in between
   * the check and this leaves names_found and the finds in step. A list of the one row added, empty when the game
   * already has the name or has ended. The time isn't checked here: started_at never changes, so the caller's check
   * of `at` against the clock can't go stale.
   */
  addFind: (orm: Database, key: GameKey, find: TypedFind, at: number) =>
    orm
      .insert(dailyFinds)
      .select(
        new QueryBuilder()
          .select({
            player_id: dailyGames.player_id,
            daily_date: dailyGames.daily_date,
            name_id: sql`${find.nameId}`.as("name_id"),
            found_at: sql`${at}`.as("found_at"),
            text: sql`${find.text}`.as("text"),
          })
          .from(dailyGames)
          .where(and(isGame(dailyGames, key), isNull(dailyGames.ended_at))),
      )
      .onConflictDoNothing()
      .returning({ name_id: dailyFinds.name_id }),
  /** Games not ended that started before `startedBefore`, oldest first, at most `limit`: their clock ran out. */
  leftRunning: (orm: Database, startedBefore: number, limit: number) =>
    orm
      .select({ player_id: dailyGames.player_id, daily_date: dailyGames.daily_date, started_at: dailyGames.started_at })
      .from(dailyGames)
      .where(and(isNull(dailyGames.ended_at), lt(dailyGames.started_at, startedBefore)))
      .orderBy(dailyGames.started_at)
      .limit(limit),
  /** The names the game found, oldest first, each with the text it was found by (null on finds made before 0036). */
  finds: (orm: Database, key: GameKey) =>
    orm
      .select({ nameId: names.id, name: names.name, text: dailyFinds.text })
      .from(dailyFinds)
      .innerJoin(names, eq(names.id, dailyFinds.name_id))
      .where(isGame(dailyFinds, key))
      .orderBy(dailyFinds.found_at, dailyFinds.name_id),
};
