// The Daily's boards: me and my friends, and the longest streaks.
// TODO(#192): each friend's result of today's Daily, and the day's ranking.
import { dayDate, dayNumber, type FriendRow, type Leaderboard } from "@initle/core";
import { QueryBuilder, and, desc, eq, friends, gt, gte, inArray, or } from "@initle/db";
import { database } from "@initle/db/d1";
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

type StreakRow = AvatarSource & { friend_code: string; name: string; cur_streak: number; best_streak: number; last_played_date: string | null; time_zone: string | null };

/**
 * The global board is the same for every viewer, so each isolate keeps it 10 s per UTC day: views cost no D1 reads
 * in between. Short on purpose: a player who hides leaves every isolate's board within 10 s. This isolate drops it
 * at once when one of its requests changes it (forgetBoards).
 */
const streakCandidatesByUtcDay = new TtlCache<number, StreakRow[]>({ ttlMs: 10_000, maxEntries: 2 });

/** A player changed how they show here: the next view reads the board again. */
export const forgetBoards = () => streakCandidatesByUtcDay.clear();
onShownPlayerChange(forgetBoards);

/** Me plus my friends, with their streaks as of `now`, each on their own date. */
export async function friendsBoard(db: D1Database, me: Player, now = calendarNow()): Promise<FriendRow[]> {
  const myFriends = new QueryBuilder().select({ friend_id: friends.friend_id }).from(friends).where(eq(friends.player_id, me.id));
  const rows = await database(db)
    .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS, last_seen_at: playersAsP.last_seen_at })
    .from(playersAsP)
    .where(or(eq(playersAsP.id, me.id), inArray(playersAsP.id, myFriends)));
  return rows.map((r) => ({
    id: r.friend_code,
    name: r.name,
    avatar: avatarOf(r),
    me: r.friend_code === me.friend_code,
    lastSeen: r.last_seen_at ?? 0,
    streak: streakOnOwnDate(r, now),
    best: r.best_streak,
  }));
}

/** The longest streaks alive on each player's own date, longest first. Hidden players are left out. */
export async function globalBoard(db: D1Database, me: Player | null, now = calendarNow()): Promise<Leaderboard> {
  const candidates = await readStreakCandidates(db, dayNumber(now));
  const alive = candidates.filter((r) => streakOnOwnDate(r, now) > 0).slice(0, BOARD_SIZE);
  return {
    streaks: alive.map((r, i) => ({ rank: i + 1, id: r.friend_code, name: r.name, avatar: avatarOf(r), me: r.friend_code === me?.friend_code, streak: r.cur_streak, best: r.best_streak })),
  };
}

/** Every shown streak alive on some date somewhere, longest first: globalBoard keeps those alive on each player's own date. */
function readStreakCandidates(db: D1Database, utcDay: number): Promise<StreakRow[]> {
  return streakCandidatesByUtcDay.getOrLoad(utcDay, () =>
    database(db)
      .select({ ...SHOWN_COLUMNS, ...STREAK_COLUMNS })
      .from(playersAsP)
      .where(and(eq(playersAsP.show_on_leaderboard, SHOWN), gt(playersAsP.cur_streak, 0), gte(playersAsP.last_played_date, dayDate(utcDay - STREAK_CANDIDATE_DAYS))))
      .orderBy(desc(playersAsP.cur_streak), desc(playersAsP.last_played_date))
      .limit(BOARD_SIZE + STREAK_SLACK),
  );
}
