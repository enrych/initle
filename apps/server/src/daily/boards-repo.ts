// The Daily's boards as D1 reads them: a date's finished games in the board's order (the daily_games_board index's),
// their count, a player's place among them, and the streak board's candidates. Hidden players are on none of them.
import { dayDate } from "@initle/core";
import { QueryBuilder, alias, and, asc, dailyGames, desc, eq, friends, gt, gte, inArray, isNotNull, lt, or, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { type AvatarSource, avatarColumns } from "../players/avatar";
import { playersAsP } from "../players/player";

export const BOARD_SIZE = 50;
/** players.show_on_leaderboard of a player on the global boards. */
const SHOWN = 1;
/** Extra streak-board candidates read, for the few whose streak lapsed on their own date but not on UTC's. */
const STREAK_SLACK = 25;
/** Streak candidates: last day played on or after this many days before UTC's date (alive on some date somewhere). */
const STREAK_CANDIDATE_DAYS = 2;

/** How a player shows on a board. */
const SHOWN_COLUMNS = { friend_code: playersAsP.friend_code, name: playersAsP.name, ...avatarColumns(playersAsP) };
/** What their streak is on their own date. */
const STREAK_COLUMNS = {
  cur_streak: playersAsP.cur_streak,
  best_streak: playersAsP.best_streak,
  last_played_date: playersAsP.last_played_date,
  time_zone: playersAsP.time_zone,
};

export type ShownRow = AvatarSource & { friend_code: string; name: string };
export type StreakRow = ShownRow & { cur_streak: number; best_streak: number; last_played_date: string | null; time_zone: string | null };
export type BoardGameRow = ShownRow & { names_found: number };

const games = alias(dailyGames, "g");
const mine = alias(dailyGames, "m");

/** The finished games of `date` by shown players. */
const shownGamesOf = (date: string) => and(eq(games.daily_date, date), isNotNull(games.names_found), eq(playersAsP.show_on_leaderboard, SHOWN));
/** Most names first, then who played first; a tie on both by the player's id, so every game has its own place. */
const BOARD_ORDER = [desc(games.names_found), asc(games.started_at), asc(games.player_id)];
/** names_found of a finished game: never null (shownGamesOf). Named, as batched rows are read by name. */
const FINISHED_NAMES_FOUND = sql<number>`${games.names_found}`.as("names_found");

export const DAILY_BOARDS = {
  /** Me and my friends, with our games of `date` (names_found null until a game ends, or with none). */
  friendsWithGames: (orm: Database, myId: number, date: string) => {
    const myFriends = new QueryBuilder().select({ friend_id: friends.friend_id }).from(friends).where(eq(friends.player_id, myId));
    return orm
      .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS, last_seen_at: playersAsP.last_seen_at, names_found: games.names_found })
      .from(playersAsP)
      .leftJoin(games, and(eq(games.player_id, playersAsP.id), eq(games.daily_date, date)))
      .where(or(eq(playersAsP.id, myId), inArray(playersAsP.id, myFriends)));
  },
  /** The date's best BOARD_SIZE games, off the index in its order. */
  top: (orm: Database, date: string) =>
    orm
      .select({ ...SHOWN_COLUMNS, names_found: FINISHED_NAMES_FOUND })
      .from(games)
      .innerJoin(playersAsP, eq(playersAsP.id, games.player_id))
      .where(shownGamesOf(date))
      .orderBy(...BOARD_ORDER)
      .limit(BOARD_SIZE),
  /** How many games of the date finished: a list of 1 row. Reads every one of them, so the caller keeps it a while. */
  total: (orm: Database, date: string) => orm.select({ n: sql<number>`COUNT(*)` }).from(games).innerJoin(playersAsP, eq(playersAsP.id, games.player_id)).where(shownGamesOf(date)),
  /**
   * The player's finished game of `date` and how many shown games are ahead of it: a list of 0 rows (not finished)
   * or 1. Only games with as many names or more are looked at, a range of the index, so a place costs about the
   * games ahead of it.
   */
  myPlace: (orm: Database, date: string, playerId: number) => {
    const isEarlier = or(lt(games.started_at, mine.started_at), and(eq(games.started_at, mine.started_at), lt(games.player_id, mine.player_id)));
    const aheadOfMine = or(gt(games.names_found, mine.names_found), and(eq(games.names_found, mine.names_found), isEarlier));
    const ahead = new QueryBuilder()
      .select({ n: sql<number>`COUNT(*)` })
      .from(games)
      .innerJoin(playersAsP, eq(playersAsP.id, games.player_id))
      .where(and(shownGamesOf(date), gte(games.names_found, mine.names_found), aheadOfMine));
    return orm
      .select({ found: sql<number>`${mine.names_found}`.as("found"), ahead: sql<number>`${ahead}`.as("ahead") })
      .from(mine)
      .where(and(eq(mine.player_id, playerId), eq(mine.daily_date, date), isNotNull(mine.names_found)));
  },
  /** Every shown streak alive on some date somewhere, longest first: the streak board keeps those alive on each player's own date. */
  streakCandidates: (orm: Database, utcDay: number) =>
    orm
      .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS })
      .from(playersAsP)
      .where(and(eq(playersAsP.show_on_leaderboard, SHOWN), gt(playersAsP.cur_streak, 0), gte(playersAsP.last_played_date, dayDate(utcDay - STREAK_CANDIDATE_DAYS))))
      .orderBy(desc(playersAsP.cur_streak), desc(playersAsP.last_played_date))
      .limit(BOARD_SIZE + STREAK_SLACK),
};
