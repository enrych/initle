// A player is identified by a secret device token (sent as `x-initle-token`, stored hashed in `devices`) and shown
// to others by a public friend code (`players.friend_code`). Each player also has a private, permanent account id
// (`players.account_id`, a UUIDv7): it is never sent to the browser. `players.id` is the database's own key: it never
// leaves the server. A Google sign-in's email, name and photo live on its identity (auth/identity-profile.ts), never here:
// a query reads the photo from there for the player's avatar (avatar.ts).
import { dayDate, localDay, msToMidnight, TOKEN_HEADER } from "@initle/core";
import { QueryBuilder, alias, eq, identities, players, sql } from "@initle/db";
import { calendarNow } from "../platform/calendar";
import { requestZone, today, UTC_ZONE } from "../platform/time-zones";
import { type AvatarSource, avatarColumns } from "./avatar";
import { zonesAfterRequest } from "./time-zone-change";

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
  /** IANA zone: decides the player's today (playerToday) and when reminders go out. */
  time_zone: string | null;
  /** A zone the player's requests moved to, waiting for its turn (time-zone-change.ts), and the date it was asked on. */
  pending_time_zone: string | null;
  pending_time_zone_asked_on: string | null;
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
  pending_time_zone: playersAsP.pending_time_zone,
  pending_time_zone_asked_on: playersAsP.pending_time_zone_asked_on,
  streak_reminders: playersAsP.streak_reminders,
  signed_in: sql<number>`EXISTS ${hasSignIn}`,
};

/** A device token in its canonical form (trimmed, lower case), or null when it isn't one. */
function normalizeToken(raw: string | null | undefined): string | null {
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

/** The player's today: their local date in the zone stored for them after this request (time-zone-change.ts), else UTC. */
export function playerToday(req: Request, player?: Player | null): number {
  return today(playerZone(req, player));
}

/** How long the player's today lasts from now, in the zone that decides it (playerToday). */
export function msLeftInPlayerToday(req: Request, player?: Player | null): number {
  return msToMidnight(playerZone(req, player) ?? UTC_ZONE, calendarNow());
}

/** The zone that decides the player's today after this request: the one stored for them, else the request's. */
function playerZone(req: Request, player?: Player | null): string | null {
  const requested = requestZone(req);
  return player ? zonesAfterRequest(player, requested, calendarNow()).time_zone : requested;
}
