// The Daily's boards: me and my friends, the global ranking and the longest streaks.
import { dayDate, dayNumber } from "@initle/core";
import { TtlCache } from "../platform/ttl-cache";
import { onShownPlayerChange } from "../players/events";
import { type Player, streakOnOwnDate } from "../players/player";
import { RANK, finished } from "./ranking";
import { calendarNow } from "../platform/calendar";

const BOARD_SIZE = 50;
/** Extra streak-board candidates read, for the few whose streak lapsed on their own date but not on UTC's. */
const STREAK_SLACK = 25;
/** Streak candidates: last solve on or after this many days before UTC's date (alive on some date somewhere). */
const STREAK_CANDIDATE_DAYS = 2;

export type TodayResult = { guesses: number; solved: boolean; done: boolean; ms: number | null };

type BoardRow = {
  friend_code: string;
  name: string;
  avatar: string;
  last_seen_at?: number;
  guesses: number | null;
  solved: number;
  done: number;
  ms: number | null;
  cur_streak: number;
  best_streak: number;
  last_solved_date: string | null;
  time_zone: string | null;
};
type Boards = { top: BoardRow[]; total: number; streaks: BoardRow[] };

/**
 * The global boards are the same for every viewer, so each isolate keeps them 10 s per day: views cost no D1 reads
 * in between. Short on purpose: a player who hides leaves every isolate's boards within 10 s. This isolate drops them
 * at once when one of its requests changes them (forgetBoards).
 */
const boardsCache = new TtlCache<string, Boards>({ ttlMs: 10_000, maxEntries: 16 });

/** A Daily finished or a player changed how they show here: the next view reads the boards again. */
export const forgetBoards = () => boardsCache.clear();
onShownPlayerChange(forgetBoards);

/** A game's columns as the boards read them (`t`: daily_results). */
const resultColumns = (t: string) => `${RANK.attempts(t)} AS guesses, ${t}.solved_at IS NOT NULL AS solved, ${finished(t)} AS done, ${RANK.ms(t)} AS ms`;

const toResult = (r: Pick<BoardRow, "guesses" | "solved" | "done" | "ms">): TodayResult => ({ guesses: r.guesses ?? 0, solved: !!r.solved, done: !!r.done, ms: r.ms });

/** Me plus my friends, each with their result of the Daily of `date` (if played) and streaks as of `now`, each on their own date. */
export async function friendsBoard(db: D1Database, me: Player, date: string, now = calendarNow()) {
  const { results } = await db
    .prepare(
      `SELECT p.friend_code, p.name, p.avatar, p.cur_streak, p.best_streak, p.last_solved_date, p.time_zone, p.last_seen_at, ${resultColumns("r")}
         FROM players p
         LEFT JOIN daily_results r ON r.player_id = p.id AND r.daily_date = ?
        WHERE p.id = ? OR p.id IN (SELECT friend_id FROM friends WHERE player_id = ?)`,
    )
    .bind(date, me.id, me.id)
    .all<BoardRow>();
  return (results ?? []).map((r) => ({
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
export async function globalBoard(db: D1Database, day: number, me: Player | null, now = calendarNow()) {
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
 * longest first (globalBoard keeps those alive on each player's own date). The order is the daily_results_date_rank index's
 * (RANK), so it reads ~BOARD_SIZE entries, in order.
 */
function readBoards(db: D1Database, date: string, now: number): Promise<Boards> {
  const utcDay = dayNumber(now);
  return boardsCache.getOrLoad(`${date}:${utcDay}`, async () => {
    const shown = `r.daily_date = ? AND ${finished("r")} AND p.show_on_leaderboard = 1`;
    const [top, total, streaks] = await db.batch([
      db
        .prepare(
          `SELECT p.friend_code, p.name, p.avatar, ${resultColumns("r")}
             FROM daily_results r JOIN players p ON p.id = r.player_id
            WHERE ${shown}
            ORDER BY ${RANK.order("r")} LIMIT ${BOARD_SIZE}`,
        )
        .bind(date),
      db.prepare(`SELECT COUNT(*) AS n FROM daily_results r JOIN players p ON p.id = r.player_id WHERE ${shown}`).bind(date),
      db
        .prepare(
          `SELECT p.friend_code, p.name, p.avatar, p.cur_streak, p.best_streak, p.last_solved_date, p.time_zone
             FROM players p
            WHERE p.show_on_leaderboard = 1 AND p.cur_streak > 0 AND p.last_solved_date >= ?
            ORDER BY p.cur_streak DESC, p.last_solved_date DESC LIMIT ${BOARD_SIZE + STREAK_SLACK}`,
        )
        .bind(dayDate(utcDay - STREAK_CANDIDATE_DAYS)),
    ]);
    return {
      top: (top!.results ?? []) as BoardRow[],
      total: (total!.results?.[0] as { n: number } | undefined)?.n ?? 0,
      streaks: (streaks!.results ?? []) as BoardRow[],
    };
  });
}

/** My result and rank for one Daily, always read fresh (one query): null until I finish. Hidden players don't push me down. */
async function myRank(db: D1Database, date: string, me: Player): Promise<{ rank: number; today: TodayResult } | null> {
  const r = await db
    .prepare(
      `SELECT ${resultColumns("m")},
              (SELECT COUNT(*) FROM daily_results r JOIN players p ON p.id = r.player_id
                WHERE r.daily_date = m.daily_date AND ${finished("r")} AND p.show_on_leaderboard = 1 AND r.player_id != m.player_id
                  AND (${RANK.order("r")}) < (${RANK.order("m")})) AS better
         FROM daily_results m WHERE m.player_id = ? AND m.daily_date = ? AND ${finished("m")}`,
    )
    .bind(me.id, date)
    .first<{ guesses: number; solved: number; done: number; ms: number; better: number }>();
  return r ? { rank: r.better + 1, today: toResult(r) } : null;
}
