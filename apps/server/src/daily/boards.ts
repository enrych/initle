// The Daily's boards: me and my friends with our games of today's Daily, the day's best games, and the longest streaks.
import { type DailyBoardRow, dayDate, dayNumber, type FriendRow, type Leaderboard } from "@initle/core";
import { QueryBuilder, alias, and, asc, dailyGames, desc, eq, friends, gt, gte, inArray, isNotNull, lt, or, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { calendarNow } from "../platform/calendar";
import { TtlCache } from "../platform/ttl-cache";
import { type AvatarSource, avatarColumns, avatarOf } from "../players/avatar";
import { onShownPlayerChange } from "../players/events";
import { type Player, playersAsP, streakOnOwnDate } from "../players/player";

const BOARD_SIZE = 50;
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

type ShownRow = AvatarSource & { friend_code: string; name: string };
type StreakRow = ShownRow & { cur_streak: number; best_streak: number; last_played_date: string | null; time_zone: string | null };
type GameRow = ShownRow & { names_found: number };
/** What every viewer sees of a day's board and the streak board. */
type SharedBoards = { top: GameRow[]; total: number; streaks: StreakRow[] };

const games = alias(dailyGames, "g");
const mine = alias(dailyGames, "m");

/**
 * The global boards are the same for every viewer, so each isolate keeps them 10 s per Daily and UTC day: views cost
 * no D1 reads in between. Short on purpose: a player who hides, or a game that ends, reaches every isolate's boards
 * within 10 s. This isolate drops them at once when one of its requests hides or shows a player (forgetBoards).
 */
const sharedBoardsByDay = new TtlCache<string, SharedBoards>({ ttlMs: 10_000, maxEntries: 8 });

/** A player changed how they show here: the next view reads the boards again. */
export const forgetBoards = () => sharedBoardsByDay.clear();
onShownPlayerChange(forgetBoards);

/** Me plus my friends, with our games of the Daily of `today` (the viewer's) and streaks as of `now`, each on our own date. */
export async function friendsBoard(db: D1Database, me: Player, today: number, now = calendarNow()): Promise<FriendRow[]> {
  const myFriends = new QueryBuilder().select({ friend_id: friends.friend_id }).from(friends).where(eq(friends.player_id, me.id));
  const rows = await database(db)
    .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS, last_seen_at: playersAsP.last_seen_at, names_found: games.names_found })
    .from(playersAsP)
    .leftJoin(games, and(eq(games.player_id, playersAsP.id), eq(games.daily_date, dayDate(today))))
    .where(or(eq(playersAsP.id, me.id), inArray(playersAsP.id, myFriends)));
  return rows.map((r) => ({
    id: r.friend_code,
    name: r.name,
    avatar: avatarOf(r),
    me: r.friend_code === me.friend_code,
    lastSeen: r.last_seen_at ?? 0,
    streak: streakOnOwnDate(r, now),
    best: r.best_streak,
    today: r.names_found,
  }));
}

/**
 * The Daily of `today` (the viewer's): its best finished games, how many finished, and my place once I have; and the
 * longest streaks alive on each player's own date. Hidden players are left out of both, and never push me down.
 */
export async function globalBoard(db: D1Database, me: Player | null, today: number, now = calendarNow()): Promise<Leaderboard> {
  const date = dayDate(today);
  const [shared, myPlace] = await Promise.all([readSharedBoards(db, date, dayNumber(now)), me ? readMyPlace(db, date, me) : null]);
  const alive = shared.streaks.filter((r) => streakOnOwnDate(r, now) > 0).slice(0, BOARD_SIZE);
  return {
    day: today,
    top: shared.top.map((r, i) => toDailyBoardRow(r, i + 1, me)),
    total: shared.total,
    me: myPlace,
    streaks: alive.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: avatarOf(r), me: r.friend_code === me?.friend_code, streak: r.cur_streak, best: r.best_streak })),
  };
}

const toDailyBoardRow = (r: GameRow, rank: number, me: Player | null): DailyBoardRow => ({ rank, id: r.friend_code, name: r.name, avatar: avatarOf(r), me: r.friend_code === me?.friend_code, found: r.names_found });

/** The finished games of `date` by shown players: in the board's order, the daily_games_board index's. */
const shownGamesOf = (date: string) => and(eq(games.daily_date, date), isNotNull(games.names_found), eq(playersAsP.show_on_leaderboard, SHOWN));
/** Most names first, then who played first; a tie on both by the player's id, so every game has its own place. */
const BOARD_ORDER = [desc(games.names_found), asc(games.started_at), asc(games.player_id)];
/** names_found of a finished game: never null (shownGamesOf). Named, as batched rows are read by name. */
const FINISHED_NAMES_FOUND = sql<number>`${games.names_found}`.as("names_found");

/**
 * The day's top games and their count, read in the index's order (about BOARD_SIZE entries for the top), and the
 * streak board's candidates: every shown streak alive on some date somewhere, longest first (globalBoard keeps those
 * alive on each player's own date).
 */
function readSharedBoards(db: D1Database, date: string, utcDay: number): Promise<SharedBoards> {
  return sharedBoardsByDay.getOrLoad(`${date}:${utcDay}`, async () => {
    const orm = database(db);
    const [top, [total], streaks] = await orm.batch([
      orm
        .select({ ...SHOWN_COLUMNS, names_found: FINISHED_NAMES_FOUND })
        .from(games)
        .innerJoin(playersAsP, eq(playersAsP.id, games.player_id))
        .where(shownGamesOf(date))
        .orderBy(...BOARD_ORDER)
        .limit(BOARD_SIZE),
      orm.select({ n: sql<number>`COUNT(*)` }).from(games).innerJoin(playersAsP, eq(playersAsP.id, games.player_id)).where(shownGamesOf(date)),
      readStreakCandidates(orm, utcDay),
    ]);
    return { top, total: total!.n, streaks };
  });
}

function readStreakCandidates(orm: Database, utcDay: number) {
  return orm
    .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS })
    .from(playersAsP)
    .where(and(eq(playersAsP.show_on_leaderboard, SHOWN), gt(playersAsP.cur_streak, 0), gte(playersAsP.last_played_date, dayDate(utcDay - STREAK_CANDIDATE_DAYS))))
    .orderBy(desc(playersAsP.cur_streak), desc(playersAsP.last_played_date))
    .limit(BOARD_SIZE + STREAK_SLACK);
}

/** My finished game of `date` and its place among the shown ones, always read fresh: null until it ends. */
async function readMyPlace(db: D1Database, date: string, me: Player): Promise<Leaderboard["me"]> {
  const isEarlier = or(lt(games.started_at, mine.started_at), and(eq(games.started_at, mine.started_at), lt(games.player_id, mine.player_id)));
  const aheadOfMine = or(gt(games.names_found, mine.names_found), and(eq(games.names_found, mine.names_found), isEarlier));
  const ahead = new QueryBuilder()
    .select({ n: sql<number>`COUNT(*)` })
    .from(games)
    .innerJoin(playersAsP, eq(playersAsP.id, games.player_id))
    .where(and(shownGamesOf(date), aheadOfMine));
  const row = await database(db)
    .select({ found: sql<number>`${mine.names_found}`.as("found"), ahead: sql<number>`${ahead}`.as("ahead") })
    .from(mine)
    .where(and(eq(mine.player_id, me.id), eq(mine.daily_date, date), isNotNull(mine.names_found)))
    .get();
  return row ? { rank: row.ahead + 1, found: row.found } : null;
}
