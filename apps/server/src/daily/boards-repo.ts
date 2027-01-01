// The Daily's boards as D1 reads them: a date's games that are over in the board's order, their count, a player's
// place among them, and the streak board's candidates. Every player is on them. A game's score is its count of
// daily_answers, counted per read: nothing about a game but its start and length is stored.
import { SECOND_MS, dayDate } from "@initle/core";
import { type SQL, and, dailyGames, eq, friends, liveEntities, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { type PlayerPhoto, photoColumns } from "../players/photo";
import { playersAsP } from "../players/player";
import { type StreakColumns, streakColumnsOf, streaksOf } from "./streak";

export const BOARD_SIZE = 50;
/** Extra streak-board candidates read, for the few whose streak lapsed on their own date but not on UTC's. */
const STREAK_SLACK = 25;
/** Streak candidates: played on or after this many days before UTC's date (alive on some date somewhere). */
const STREAK_CANDIDATE_DAYS = 2;

/** How a player shows on a board. */
const SHOWN_COLUMNS = { friend_code: playersAsP.friend_code, name: playersAsP.name, ...photoColumns(playersAsP) };

type ShownRow = PlayerPhoto & { friend_code: string; name: string };
export type StreakRow = ShownRow & StreakColumns & { time_zone: string | null };
export type BoardGameRow = ShownRow & { score: number };

/** The moment the boards are read at, and the Worker's time scale its games' clocks run at. */
export type BoardsAt = { now: number; timeScale: number };

/**
 * Whether the game of daily_games row `game` is over `at` its moment: its own length has run out. The length is
 * scaled as phaseClock.length scales it (rounded), so a game leaves "playing" and reaches the boards at once.
 */
const isOver = (game: SQL, at: BoardsAt) => sql`${game}.started_at + ROUND(${game}.seconds * ${SECOND_MS} * 1.0 / ${at.timeScale}) <= ${at.now}`;

/**
 * The games of `date` that are over `at` its moment, each with its score (the live entities it named:
 * one deleted since no longer counts) and place: most entities first, then who started first; a tie on both by the
 * player's id, so every game has its own place.
 */
function scoredGamesOf(date: string, at: BoardsAt): SQL {
  return sql`(SELECT player_id, score, ROW_NUMBER() OVER (ORDER BY score DESC, started_at, player_id) AS place FROM (
      SELECT g.player_id, g.started_at, COUNT(e.id) AS score
      FROM daily_games g
        LEFT JOIN daily_answers a ON a.player_id = g.player_id AND a.daily_date = g.daily_date
        LEFT JOIN ${liveEntities} e ON e.id = a.entity_id
      WHERE g.daily_date = ${date} AND ${isOver(sql.raw("g"), at)}
      GROUP BY g.player_id
    ))`;
}

const SCORED = sql.raw("scored");
const STREAKS = "streaks";

export const DAILY_BOARDS = {
  /** Me and my friends, with the score of our games of `date` once over (null before, or with none), and our streaks. */
  friendsWithGames: (orm: Database, myId: number, date: string, at: BoardsAt) => {
    const shownIds = sql`(SELECT ${myId} UNION ALL SELECT ${friends.friend_id} FROM ${friends} WHERE ${friends.player_id} = ${myId})`;
    return orm
      .select({ ...SHOWN_COLUMNS, ...streakColumnsOf(STREAKS), time_zone: playersAsP.time_zone, last_seen_at: playersAsP.last_seen_at, score: sql<number | null>`${SCORED}.score`.as("score") })
      .from(playersAsP)
      .leftJoin(sql`${streaksOf(shownIds)} ${sql.raw(STREAKS)}`, sql`${sql.raw(STREAKS)}.player_id = ${playersAsP.id}`)
      .leftJoin(sql`${scoredGamesOf(date, at)} ${SCORED}`, sql`${SCORED}.player_id = ${playersAsP.id}`)
      .where(sql`${playersAsP.id} IN ${shownIds}`);
  },
  /** The date's best BOARD_SIZE games that are over. Scores every one of them. */
  top: (orm: Database, date: string, at: BoardsAt) =>
    orm
      .select({ ...SHOWN_COLUMNS, score: sql<number>`${SCORED}.score`.as("score") })
      .from(sql`${scoredGamesOf(date, at)} ${SCORED}`)
      .innerJoin(playersAsP, sql`${playersAsP.id} = ${SCORED}.player_id`)
      .orderBy(sql`${SCORED}.place`)
      .limit(BOARD_SIZE),
  /** How many games of the date are over: a list of 1 row. */
  total: (orm: Database, date: string, at: BoardsAt) =>
    orm
      .select({ n: sql<number>`COUNT(*)` })
      .from(dailyGames)
      .where(and(eq(dailyGames.daily_date, date), isOver(sql`${dailyGames}`, at))),
  /** The player's game of `date` once over, with its score and place: a list of 0 rows (not over) or 1. */
  myPlace: (orm: Database, date: string, at: BoardsAt, playerId: number) =>
    orm.all<{ score: number; place: number }>(sql`SELECT score, place FROM ${scoredGamesOf(date, at)} WHERE player_id = ${playerId}`),
  /**
   * The longest streaks of the players who played on some date alive somewhere (from STREAK_CANDIDATE_DAYS before
   * UTC's date): the streak board keeps those alive on each player's own date.
   */
  streakCandidates: (orm: Database, utcDay: number) => {
    // Without the hint SQLite walks every game in player order for the DISTINCT, rather than the last days' dates.
    const recentPlayers = sql`(SELECT DISTINCT player_id FROM daily_games INDEXED BY daily_games_daily_date WHERE daily_date >= ${dayDate(utcDay - STREAK_CANDIDATE_DAYS)})`;
    const streaks = sql.raw(STREAKS);
    return orm
      .select({ ...SHOWN_COLUMNS, ...streakColumnsOf(STREAKS), time_zone: playersAsP.time_zone })
      .from(sql`${streaksOf(recentPlayers)} ${streaks}`)
      .innerJoin(playersAsP, sql`${playersAsP.id} = ${streaks}.player_id`)
      .orderBy(sql`${streaks}.last_run DESC`, sql`${streaks}.last_daily_date DESC`)
      .limit(BOARD_SIZE + STREAK_SLACK);
  },
};
