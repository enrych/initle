// A player is identified by a secret device token (sent as `x-initle-token`, stored hashed in `devices`) and shown
// to others by a public friend code (`players.friend_code`). Each player also has a private, permanent account id
// (`players.account_id`, a UUIDv7): it is never sent to the browser. `players.id` is the database's own key: it never
// leaves the server. A Google sign-in's email, name and photo live on its identity (auth/identity-profile.ts), never here:
// a query reads the photo from there for the player's avatar (avatar.ts).
import { DAY_MS, dayDate, localDay, TOKEN_HEADER } from "@initle/core";
import { QueryBuilder, alias, eq, identities, players, sql } from "@initle/db";
import { requestZone, today } from "../platform/time-zones";
import { type AvatarSource, avatarColumns } from "./avatar";

const TOKEN_RE = /^[0-9a-f]{16,128}$/;

export type Player = AvatarSource & {
  /** Internal: never in a response, a room or analytics. */
  id: number;
  /** Private: never put this in a response or a room view. */
  account_id: string;
  /** Public: the only id the browser sees. */
  friend_code: string;
  name: string;
  show_on_leaderboard: number;
  cur_streak: number;
  best_streak: number;
  /** The date of the Daily last played: the streak lives while it's yesterday or later. */
  last_played_date: string | null;
  /** IANA zone: decides the player's today (playerZone) and when reminders go out. */
  time_zone: string | null;
  /** When time_zone last changed (ms): null when it never has since that was kept. */
  time_zone_changed_at: number | null;
  /** 1: send a reminder before the streak breaks. The settings opt-out sets 0. */
  streak_reminders: number;
  /** 1 if the player has a saved sign-in (identities), for analytics' is_signed_in. */
  signed_in: number;
};

/** players as every Player query names it (`p`). */
export const playersAsP = alias(players, "p");

const hasSignIn = new QueryBuilder().select({ one: sql`1` }).from(identities).where(eq(identities.player_id, playersAsP.id));

/** A Player as every query reads it (from playersAsP). */
export const PLAYER_COLUMNS = {
  id: playersAsP.id,
  account_id: playersAsP.account_id,
  friend_code: playersAsP.friend_code,
  name: playersAsP.name,
  ...avatarColumns(playersAsP),
  show_on_leaderboard: playersAsP.show_on_leaderboard,
  cur_streak: playersAsP.cur_streak,
  best_streak: playersAsP.best_streak,
  last_played_date: playersAsP.last_played_date,
  time_zone: playersAsP.time_zone,
  time_zone_changed_at: playersAsP.time_zone_changed_at,
  streak_reminders: playersAsP.streak_reminders,
  signed_in: sql<number>`EXISTS ${hasSignIn}`,
};

/** A device token in its canonical form (trimmed, lower case), or null when it isn't one. */
export function normalizeToken(raw: string | null | undefined): string | null {
  const token = raw?.trim().toLowerCase();
  return token && TOKEN_RE.test(token) ? token : null;
}

/** Whether `token` is a device token as stored (already lower case). */
export const isDeviceToken = (token: string) => TOKEN_RE.test(token);

export const readToken = (req: Request): string | null => normalizeToken(req.headers.get(TOKEN_HEADER));

/** Streak as it stands on day `today` (the player's own today): a streak survives until the day after its last day played ends. */
export function liveStreak(p: Pick<Player, "cur_streak" | "last_played_date">, today: number): number {
  return p.last_played_date !== null && p.last_played_date >= dayDate(today - 1) ? p.cur_streak : 0;
}

/** A player's streak as it stands at `now` on their own date (their time zone, not the viewer's). */
export const streakOnOwnDate = (p: Pick<Player, "cur_streak" | "last_played_date" | "time_zone">, now: number) => liveStreak(p, localDay(p.time_zone, now));

/**
 * How long a stored zone stays before a request may change it. The zone decides the date of the player's Daily: were
 * it free to change, switching zones would open yesterday's Daily (to save a streak) or tomorrow's, the same day.
 * A traveller's new zone is taken on their first request a day after the last change.
 */
export const TIME_ZONE_CHANGE_GAP_MS = DAY_MS;

/** Whether the player's stored zone may change at `now`. The write that changes it checks the same (timeZoneChange). */
const canChangeTimeZone = (p: Pick<Player, "time_zone_changed_at">, now: number) => p.time_zone_changed_at === null || now - p.time_zone_changed_at >= TIME_ZONE_CHANGE_GAP_MS;

/** The zone that decides the player's today at `now`: the one the request names when the stored one may change to it, else the stored one. */
export function playerZone(player: Player | null | undefined, requested: string | null, now: number): string | null {
  if (!player) return requested;
  if (requested === null || requested === player.time_zone || !canChangeTimeZone(player, now)) return player.time_zone;
  return requested;
}

/** The player's today: their local date in playerZone, else UTC. */
export const playerToday = (req: Request, player?: Player | null) => today(playerZone(player, requestZone(req), Date.now()));
