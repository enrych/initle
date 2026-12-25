// The Daily's boards: me and my friends, the global ranking and the longest streaks.
import { dayDate, dayNumber, type FriendRow, type Leaderboard, type TodayResult } from "@initle/core";
import { QueryBuilder, alias, and, dailyResults, desc, eq, friends, gt, gte, inArray, ne, or, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { TtlCache } from "../platform/ttl-cache";
import { onShownPlayerChange } from "../players/events";
import { type Player, playersAsP, streakOnOwnDate } from "../players/player";
import { type GameColumns, RANK, finished } from "./ranking";
import { calendarNow } from "../platform/calendar";

const BOARD_SIZE = 50;
/** players.show_on_leaderboard of a player on the global boards. */
const SHOWN = 1;
/** Extra streak-board candidates read, for the few whose streak lapsed on their own date but not on UTC's. */
const STREAK_SLACK = 25;
/** Streak candidates: last day played on or after this many days before UTC's date (alive on some date somewhere). */
const STREAK_CANDIDATE_DAYS = 2;


const results = alias(dailyResults, "r");
const mine = alias(dailyResults, "m");

/** How a player shows on a board. */
const SHOWN_COLUMNS = { friend_code: playersAsP.friend_code, name: playersAsP.name, avatar: playersAsP.avatar };
/** What their streak is on their own date. */
const STREAK_COLUMNS = {
  cur_streak: playersAsP.cur_streak,
  best_streak: playersAsP.best_streak,
  last_played_date: playersAsP.last_played_date,
  time_zone: playersAsP.time_zone,
};

/** A game's columns as the boards read them (`t`: daily_results or an alias). Aliased: batched rows are read by name. */
const resultColumns = (t: GameColumns) => ({
  guesses: RANK.guesses(t).as("guesses"),
  solved: sql<number>`${t.solved_at} IS NOT NULL`.as("solved"),
  done: finished(t).as("done"),
  ms: RANK.ms(t).as("ms"),
});

type ResultRow = { guesses: number | null; solved: number; done: number; ms: number | null };
type ShownRow = { friend_code: string; name: string; avatar: string };
type StreakRow = ShownRow & { cur_streak: number; best_streak: number; last_played_date: string | null; time_zone: string | null };
type Boards = { top: (ShownRow & ResultRow)[]; total: number; streaks: StreakRow[] };

/**
 * The global boards are the same for every viewer, so each isolate keeps them 10 s per day: views cost no D1 reads
 * in between. Short on purpose: a player who hides leaves every isolate's boards within 10 s. This isolate drops them
 * at once when one of its requests changes them (forgetBoards).
 */
const boardsCache = new TtlCache<string, Boards>({ ttlMs: 10_000, maxEntries: 16 });

/** A Daily finished or a player changed how they show here: the next view reads the boards again. */
export const forgetBoards = () => boardsCache.clear();
onShownPlayerChange(forgetBoards);

const toResult = (r: ResultRow): TodayResult => ({ guesses: r.guesses ?? 0, solved: !!r.solved, done: !!r.done, ms: r.ms });

/** Me plus my friends, each with their result of the Daily of `date` (if played) and streaks as of `now`, each on their own date. */
export async function friendsBoard(db: D1Database, me: Player, date: string, now = calendarNow()): Promise<FriendRow[]> {
  const myFriends = new QueryBuilder().select({ friend_id: friends.friend_id }).from(friends).where(eq(friends.player_id, me.id));
  const rows = await database(db)
    .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS, last_seen_at: playersAsP.last_seen_at, ...resultColumns(results) })
    .from(playersAsP)
    .leftJoin(results, and(eq(results.player_id, playersAsP.id), eq(results.daily_date, date)))
    .where(or(eq(playersAsP.id, me.id), inArray(playersAsP.id, myFriends)));
  return rows.map((r) => ({
    id: r.friend_code,
    name: r.name,
    avatar: r.avatar,
    me: r.friend_code === me.friend_code,
    lastSeen: r.last_seen_at ?? 0,
    streak: streakOnOwnDate(r, now),
    best: r.best_streak,
    today: r.guesses ? toResult(r) : null,
  }));
}

/** Global ranking for the Daily of `day`: solved first, then fewest guesses, then fastest. Hidden players are left out. */
export async function globalBoard(db: D1Database, day: number, me: Player | null, now = calendarNow()): Promise<Leaderboard> {
  const date = dayDate(day);
  const [boards, mine] = await Promise.all([readBoards(db, date, now), me ? myRank(db, date, me) : null]);
  const streaks = boards.streaks.filter((r) => streakOnOwnDate(r, now) > 0).slice(0, BOARD_SIZE);
  return {
    day,
    total: boards.total,
    top: boards.top.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: r.avatar, me: r.friend_code === me?.friend_code, today: toResult(r) })),
    streaks: streaks.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: r.avatar, me: r.friend_code === me?.friend_code, streak: r.cur_streak, best: r.best_streak })),
    me: mine,
  };
}

/**
 * The top of the board, its count, and the streak board's candidates: every streak alive on some date somewhere,
 * longest first (globalBoard keeps those alive on each player's own date). The order is the daily_results_date_ranking index's
 * (RANK), so it reads ~BOARD_SIZE entries, in order.
 */
function readBoards(db: D1Database, date: string, now: number): Promise<Boards> {
  const utcDay = dayNumber(now);
  return boardsCache.getOrLoad(`${date}:${utcDay}`, async () => {
    const orm = database(db);
    const shown = and(eq(results.daily_date, date), finished(results), eq(playersAsP.show_on_leaderboard, SHOWN));
    const [top, total, streaks] = await orm.batch([
      orm
        .select({ ...SHOWN_COLUMNS, ...resultColumns(results) })
        .from(results)
        .innerJoin(playersAsP, eq(playersAsP.id, results.player_id))
        .where(shown)
        .orderBy(...RANK.order(results))
        .limit(BOARD_SIZE),
      orm.select({ n: sql<number>`COUNT(*)`.as("n") }).from(results).innerJoin(playersAsP, eq(playersAsP.id, results.player_id)).where(shown),
      orm
        .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS })
        .from(playersAsP)
        .where(and(eq(playersAsP.show_on_leaderboard, SHOWN), gt(playersAsP.cur_streak, 0), gte(playersAsP.last_played_date, dayDate(utcDay - STREAK_CANDIDATE_DAYS))))
        .orderBy(desc(playersAsP.cur_streak), desc(playersAsP.last_played_date))
        .limit(BOARD_SIZE + STREAK_SLACK),
    ]);
    return { top, total: total[0]?.n ?? 0, streaks };
  });
}

/** My result and rank for one Daily, always read fresh (one query): null until I finish. Hidden players don't push me down. */
async function myRank(db: D1Database, date: string, me: Player): Promise<Leaderboard["me"]> {
  const better = new QueryBuilder()
    .select({ n: sql<number>`COUNT(*)` })
    .from(results)
    .innerJoin(playersAsP, eq(playersAsP.id, results.player_id))
    .where(
      and(
        eq(results.daily_date, mine.daily_date),
        finished(results),
        eq(playersAsP.show_on_leaderboard, SHOWN),
        ne(results.player_id, mine.player_id),
        sql`(${sql.join(RANK.order(results), sql`, `)}) < (${sql.join(RANK.order(mine), sql`, `)})`,
      ),
    );
  const r = await database(db)
    .select({ ...resultColumns(mine), better: sql<number>`${better}`.as("better") })
    .from(mine)
    .where(and(eq(mine.player_id, me.id), eq(mine.daily_date, date), finished(mine)))
    .get();
  return r ? { rank: r.better + 1, today: toResult(r) } : null;
}
