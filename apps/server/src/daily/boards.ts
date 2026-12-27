// The Daily's boards: me and my friends with our games of today's Daily, the day's best games, and the longest streaks.
import { type DailyBoardRow, dayDate, dayNumber, type FriendRow, type Leaderboard, MINUTE_MS } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { calendarNow } from "../platform/calendar";
import { TtlCache } from "../platform/ttl-cache";
import { avatarOf } from "../players/avatar";
import { onShownPlayerChange } from "../players/events";
import { type Player, streakOnOwnDate } from "../players/player";
import { BOARD_SIZE, type BoardGameRow, DAILY_BOARDS, type StreakRow } from "./boards-repo";

/** What every viewer sees of a day's board and the streak board. */
type SharedBoards = { top: BoardGameRow[]; total: number; streaks: StreakRow[] };

/**
 * The global boards are the same for every viewer, so each isolate keeps them 10 s per Daily and UTC day: views cost
 * no D1 reads in between. Short on purpose: a player who hides, or a game that ends, reaches every isolate's boards
 * within 10 s. This isolate drops them at once when one of its requests hides or shows a player (forgetBoards).
 */
const sharedBoardsByDay = new TtlCache<string, SharedBoards>({ ttlMs: 10_000, maxEntries: 8 });
/**
 * How many finished a date's Daily, per isolate: counting reads every finished game (20,000 rows at 10,000 games), so
 * it is read again only every 5 minutes. A count a few minutes behind is fine beside a top read every 10 s.
 */
const totalsByDate = new TtlCache<string, number>({ ttlMs: 5 * MINUTE_MS, maxEntries: 8 });

/** A player changed how they show here: the next view reads the boards again. */
export function forgetBoards() {
  sharedBoardsByDay.clear();
  totalsByDate.clear();
}
onShownPlayerChange(forgetBoards);

/** Me plus my friends, with our games of the Daily of `today` (the viewer's) and streaks as of `now`, each on our own date. */
export async function friendsBoard(db: D1Database, me: Player, today: number, now = calendarNow()): Promise<FriendRow[]> {
  const rows = await DAILY_BOARDS.friendsWithGames(database(db), me.id, dayDate(today));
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
  const orm = database(db);
  const date = dayDate(today);
  const shared = await readSharedBoards(orm, date, dayNumber(now));
  const myPlace = me ? (placeInTop(shared.top, me) ?? (await readMyPlace(orm, date, me))) : null;
  const alive = shared.streaks.filter((r) => streakOnOwnDate(r, now) > 0).slice(0, BOARD_SIZE);
  return {
    day: today,
    top: shared.top.map((r, i) => toDailyBoardRow(r, i + 1, me)),
    // The total is older than the top and my place: never fewer than they show.
    total: Math.max(shared.total, shared.top.length, myPlace?.rank ?? 0),
    me: myPlace,
    streaks: alive.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: avatarOf(r), me: r.friend_code === me?.friend_code, streak: r.cur_streak, best: r.best_streak })),
  };
}

const toDailyBoardRow = (r: BoardGameRow, rank: number, me: Player | null): DailyBoardRow => ({ rank, id: r.friend_code, name: r.name, avatar: avatarOf(r), me: r.friend_code === me?.friend_code, found: r.names_found });

/**
 * The day's top games, its total and the streak board's candidates, as every viewer sees them: one D1 trip, the
 * total read in it only when its own cache has none.
 */
function readSharedBoards(orm: Database, date: string, utcDay: number): Promise<SharedBoards> {
  return sharedBoardsByDay.getOrLoad(`${date}:${utcDay}`, async () => {
    const cachedTotal = totalsByDate.get(date);
    if (cachedTotal !== undefined) {
      const [top, streaks] = await orm.batch([DAILY_BOARDS.top(orm, date), DAILY_BOARDS.streakCandidates(orm, utcDay)]);
      return { top, total: cachedTotal, streaks };
    }
    const [top, streaks, [counted]] = await orm.batch([DAILY_BOARDS.top(orm, date), DAILY_BOARDS.streakCandidates(orm, utcDay), DAILY_BOARDS.total(orm, date)]);
    totalsByDate.set(date, counted!.n);
    return { top, total: counted!.n, streaks };
  });
}

/** My place when my game is in the top: no read. */
function placeInTop(top: BoardGameRow[], me: Player): Leaderboard["me"] {
  const at = top.findIndex((r) => r.friend_code === me.friend_code);
  return at === -1 ? null : { rank: at + 1, found: top[at]!.names_found };
}

/** My finished game of `date` and its place among the shown ones, read fresh: null until it ends. */
async function readMyPlace(orm: Database, date: string, me: Player): Promise<Leaderboard["me"]> {
  const [row] = await DAILY_BOARDS.myPlace(orm, date, me.id);
  return row ? { rank: row.ahead + 1, found: row.found } : null;
}
