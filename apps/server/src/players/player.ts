// A player is identified by a secret token the server signs for their account id (sent as `x-initle-token`,
// player-token.ts) and shown to others by a public friend code (`players.friend_code`). The account id
// (`players.account_id`, a UUIDv7) is private and permanent: only the player's own token carries it (readable, not
// secret from them). `players.id` is the database's own key: it never leaves the server. A Google sign-in's email,
// name and photo live on its identity (auth/identity-profile.ts), never here: a query reads the photo from there for
// the player's avatar (photo.ts).
import { msToMidnight } from "@initle/core";
import { QueryBuilder, alias, eq, identities, players, sql } from "@initle/db";
import { calendarNow } from "../platform/calendar";
import { requestZone, today, UTC_ZONE } from "../platform/time-zones";
import { type PlayerPhoto, photoColumns } from "./photo";
import { zoneAfterRequest } from "./time-zone-change";

export type Player = PlayerPhoto & {
  /** Internal: never in a response, a room or analytics. */
  id: number;
  /** Private: never put this in a response or a room view. Only the player's own token carries it. */
  account_id: string;
  /** Public: the only id the browser sees. */
  friend_code: string;
  name: string;
  /** IANA zone: decides the player's today (playerToday) and when reminders go out. */
  time_zone: string | null;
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
  ...photoColumns(playersAsP),
  time_zone: playersAsP.time_zone,
  signed_in: sql<number>`EXISTS ${hasSignIn}`,
};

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
  return player ? zoneAfterRequest(player.time_zone, requested, calendarNow()) : requested;
}
