// A player is identified by a secret device token (sent as `x-initle-token`, stored hashed in `devices`) and shown
// to others by a public friend code (`players.friend_code`). Each player also has a private, permanent account id
// (`players.account_id`, a UUIDv7): it is never sent to the browser. `players.id` is the database's own key: it never
// leaves the server. No emails.
import { dayDate, localDay } from "@initle/core";
import { requestZone, today } from "../platform/time-zones";

export const TOKEN_HEADER = "x-initle-token";
const TOKEN_RE = /^[0-9a-f]{16,128}$/;
/** Friend codes are 6 characters, 7 once 6-character codes fill up (player-repo.ts friendCodeLength). */
export const FRIEND_CODE_RE = /^[A-HJ-NP-Z2-9]{6,7}$/;

export type Player = {
  /** Internal: never in a response, a room or analytics. */
  id: number;
  /** Private: never put this in a response or a room view. */
  account_id: string;
  /** Public: the only id the browser sees. */
  friend_code: string;
  name: string;
  avatar: string;
  show_on_leaderboard: number;
  cur_streak: number;
  best_streak: number;
  last_solved_puzzle_id: string | null;
  /** The daily_date of last_solved_puzzle_id (read with the player): the streak lives while it's yesterday or later. */
  last_solved_date: string | null;
  /** IANA zone: decides the player's today when a request doesn't name one, and when reminders go out. */
  time_zone: string | null;
  /** 1: send a reminder before the streak breaks. The settings opt-out sets 0. */
  streak_reminders: number;
  /** 1 if the player has a saved sign-in (identities), for analytics' is_signed_in. */
  signed_in: number;
};

/** A Player as every query reads it: `p` is players, `z` the puzzle last solved (LAST_SOLVED). */
export const PLAYER_COLUMNS =
  "p.id, p.account_id, p.friend_code, p.name, p.avatar, p.show_on_leaderboard, p.cur_streak, p.best_streak, p.last_solved_puzzle_id, z.daily_date AS last_solved_date, p.time_zone, p.streak_reminders, " +
  "EXISTS (SELECT 1 FROM identities i WHERE i.player_id = p.id) AS signed_in";
export const LAST_SOLVED = "LEFT JOIN puzzles z ON z.id = p.last_solved_puzzle_id";

/** A device token in its canonical form (trimmed, lower case), or null when it isn't one. */
export function normalizeToken(raw: string | null | undefined): string | null {
  const token = raw?.trim().toLowerCase();
  return token && TOKEN_RE.test(token) ? token : null;
}

/** Whether `token` is a device token as stored (already lower case). */
export const isDeviceToken = (token: string) => TOKEN_RE.test(token);

export const readToken = (req: Request): string | null => normalizeToken(req.headers.get(TOKEN_HEADER));

/** Streak as it stands on day `today` (the player's own today): a streak survives until the day after its last solve ends. */
export function liveStreak(p: Pick<Player, "cur_streak" | "last_solved_date">, today: number): number {
  return p.last_solved_date !== null && p.last_solved_date >= dayDate(today - 1) ? p.cur_streak : 0;
}

/** A player's streak as it stands at `now` on their own date (their time zone, not the viewer's). */
export const streakOnOwnDate = (p: Pick<Player, "cur_streak" | "last_solved_date" | "time_zone">, now: number) => liveStreak(p, localDay(p.time_zone, now));

/** The player's today: the zone this request names, else the one stored for them, else UTC. */
export const playerToday = (req: Request, player?: Player | null) => today(requestZone(req) ?? player?.time_zone);

/** The Daily number asked for in `?day=`, up to `todayNumber`; anything else is today. */
export function requestedDay(url: URL, todayNumber: number): number {
  const requested = Number(url.searchParams.get("day") ?? todayNumber);
  return Number.isInteger(requested) && requested >= 1 && requested <= todayNumber ? requested : todayNumber;
}
