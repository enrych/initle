// The Daily's boards: me and my friends with our games of today's Daily, the day's best games, and the longest streaks.
import { DAILY_LENGTH_MS, type DailyBoardRow, dayDate, dayNumber, type FriendRow, type Leaderboard, MINUTE_MS, phaseClock } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { calendarNow } from "../platform/calendar";
import { timeScale } from "../platform/time-scale";
import { TtlCache } from "../platform/ttl-cache";
import { onShownPlayerChange } from "../players/events";
import type { Player } from "../players/player";
import { BOARD_SIZE, type BoardGameRow, DAILY_BOARDS, type StreakRow } from "./boards-repo";
import { streakOnOwnDate, streakRecordOf } from "./streak";

type BoardsEnv = Pick<Env, "DB" | "TEST_TIME_SCALE">;

/** What every viewer sees of a day's board. */
type SharedBoard = { top: BoardGameRow[]; total: number };

/**
 * The global boards are the same for every viewer, so each isolate keeps a day's board 10 s: views cost no D1 reads
 * in between. Short on purpose: a renamed player, or a game that is over, reaches every isolate's board within 10 s.
 * This isolate drops them at once when one of its requests changes how a player shows (forgetBoards).
 */
const sharedBoardsByDate = new TtlCache<string, SharedBoard>({ ttlMs: 10_000, maxEntries: 8 });
/**
 * The streak board's candidates, per UTC day: a streak moves at most once a day per player, and reading them reads
 * every game of every player who played in the last days, so they are read again only every 5 minutes.
 */
const streakCandidatesByDay = new TtlCache<number, StreakRow[]>({ ttlMs: 5 * MINUTE_MS, maxEntries: 4 });

/** A player changed how they show here: the next view reads the boards again. */
export function forgetBoards() {
  sharedBoardsByDate.clear();
  streakCandidatesByDay.clear();
}
onShownPlayerChange(forgetBoards);

/** Me plus my friends, with the scores of our games of the Daily of `today` (the viewer's) and our streaks as of `now`, each on our own date. */
export async function friendsBoard(env: BoardsEnv, me: Player, today: number, now = calendarNow()): Promise<FriendRow[]> {
  const rows = await DAILY_BOARDS.friendsWithGames(database(env.DB), me.id, dayDate(today), startedBeforeOver(env, now));
  return rows.map((r) => {
    const streak = streakRecordOf(r);
    return {
      id: r.friend_code,
      name: r.name,
      photoUrl: r.photo_url,
      me: r.friend_code === me.friend_code,
      lastSeen: r.last_seen_at ?? 0,
      streak: streakOnOwnDate(streak, r.time_zone, now),
      best: streak.best,
      score: r.score,
    };
  });
}

/**
 * The Daily of `today` (the viewer's): its best games that are over, how many are, and my place once mine is; and
 * the longest streaks alive on each player's own date.
 */
export async function globalBoard(env: BoardsEnv, me: Player | null, today: number, now = calendarNow()): Promise<Leaderboard> {
  const orm = database(env.DB);
  const date = dayDate(today);
  const startedBefore = startedBeforeOver(env, now);
  const [shared, candidates] = await Promise.all([readSharedBoard(orm, date, startedBefore), readStreakCandidates(orm, dayNumber(now))]);
  const myPlace = me ? (placeInTop(shared.top, me) ?? (await readMyPlace(orm, date, startedBefore, me))) : null;
  return {
    day: today,
    top: shared.top.map((r, i) => toDailyBoardRow(r, i + 1, me)),
    // The total is older than my place: never fewer than it shows.
    total: Math.max(shared.total, shared.top.length, myPlace?.rank ?? 0),
    me: myPlace,
    streaks: aliveStreaks(candidates, me, now),
  };
}

/** Games started before this are over at `now`: their clock has run out. */
const startedBeforeOver = (env: BoardsEnv, now: number) => now - phaseClock(timeScale(env)).length(DAILY_LENGTH_MS) + 1;

const toDailyBoardRow = (r: BoardGameRow, rank: number, me: Player | null): DailyBoardRow => ({ rank, id: r.friend_code, name: r.name, photoUrl: r.photo_url, me: r.friend_code === me?.friend_code, score: r.score });

/** The day's top games and their total, as every viewer sees them: one D1 trip. */
function readSharedBoard(orm: Database, date: string, startedBefore: number): Promise<SharedBoard> {
  return sharedBoardsByDate.getOrLoad(date, async () => {
    const [top, [counted]] = await orm.batch([DAILY_BOARDS.top(orm, date, startedBefore), DAILY_BOARDS.total(orm, date, startedBefore)]);
    return { top, total: counted!.n };
  });
}

const readStreakCandidates = (orm: Database, utcDay: number) => streakCandidatesByDay.getOrLoad(utcDay, () => DAILY_BOARDS.streakCandidates(orm, utcDay));

/** The candidates whose streak is alive on their own date at `now`, longest first, at most BOARD_SIZE. */
function aliveStreaks(candidates: StreakRow[], me: Player | null, now: number): Leaderboard["streaks"] {
  const alive = candidates.map((r) => ({ row: r, streak: streakRecordOf(r) })).filter(({ row, streak }) => streakOnOwnDate(streak, row.time_zone, now) > 0);
  return alive.slice(0, BOARD_SIZE).map(({ row, streak }, i) => ({
    rank: i + 1,
    id: row.friend_code,
    name: row.name,
    photoUrl: row.photo_url,
    me: row.friend_code === me?.friend_code,
    streak: streak.lastRun,
    best: streak.best,
  }));
}

/** My place when my game is in the top: no read. */
function placeInTop(top: BoardGameRow[], me: Player): Leaderboard["me"] {
  const at = top.findIndex((r) => r.friend_code === me.friend_code);
  return at === -1 ? null : { rank: at + 1, score: top[at]!.score };
}

/** My game of `date` once over, and its place among the date's, read fresh: null until it is over. */
async function readMyPlace(orm: Database, date: string, startedBefore: number, me: Player): Promise<Leaderboard["me"]> {
  const [row] = await DAILY_BOARDS.myPlace(orm, date, startedBefore, me.id);
  return row ? { rank: row.place, score: row.score } : null;
}
