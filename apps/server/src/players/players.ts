// The player use cases: who a token is, their profile, their presence, and deleting them.
import { MINUTE_MS, checkName, suggestName, type Profile, type ProfileRequest, ApiErrorCode } from "@initle/core";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { writesPaused } from "../platform/maintenance";
import type { MayCreate } from "../platform/rate-limits";
import { requestZone } from "../platform/time-zones";
import { publishShownPlayerChange } from "./events";
import { database } from "@initle/db/d1";
import { loadStreak, streakOnOwnDate } from "../daily/streak";
import type { Player } from "./player";
import { calendarNow } from "../platform/calendar";
import { deletePlayer, findPlayerByFriendCode, findPlayerByToken, insertPlayer, saveLastSeen, updateName } from "./player-repo";
import type { PlayerToken } from "./player-token";
import { zoneAfterRequest } from "./time-zone-change";

export const TOO_MANY = "Too many new players from your network. Try again in a minute.";

/** The new-player backstop refused this device a player: the app plays on as a guest. */
export const tooManyPlayersError = () => new HttpError(429, TOO_MANY, ApiErrorCode.TOO_MANY_PLAYERS);
/** Presence ("active 12m ago") is written at most this often per player. */
const LAST_SEEN_GAP_MS = MINUTE_MS;

/**
 * The player behind this token, created on the spot (with a suggested name) for a new visitor. Only the HTTP path
 * creates players; rooms just look them up. Null only when `mayCreate` refuses (too many new players from one IP):
 * the request then goes on as a guest.
 */
export async function ensurePlayer(db: D1Database, token: PlayerToken, mayCreate: MayCreate): Promise<Player | null> {
  const found = await findPlayerByToken(db, token);
  if (found) return found;
  if (!(await mayCreate())) return null;
  return insertPlayer(db, suggestName());
}

/**
 * Update `existing`'s profile, or create a player with it when there is none. Throws a 400 for a rejected name and a
 * 429 over the new-player limit.
 */
export async function saveProfile(db: D1Database, existing: Player | null, input: ProfileRequest, mayCreate: MayCreate): Promise<Player> {
  const name = checkName(input.name);
  if (!name.ok) throw new HttpError(400, name.message);
  if (existing) return renamePlayer(db, existing, name.text);
  if (!(await mayCreate())) throw tooManyPlayersError();
  return insertPlayer(db, name.text);
}

async function renamePlayer(db: D1Database, existing: Player, name: string): Promise<Player> {
  await updateName(db, existing.id, name, Date.now());
  if (name !== existing.name) publishShownPlayerChange();
  return { ...existing, name };
}

/** What anyone may see of the player with this friend code, or null. */
export async function publicProfile(db: D1Database, code: string, now = calendarNow()): Promise<Profile | null> {
  const p = await findPlayerByFriendCode(db, code);
  if (!p) return null;
  const streak = await loadStreak(database(db), p.id);
  return { id: p.friend_code, name: p.name, photoUrl: p.photo_url, streak: streakOnOwnDate(streak, p.time_zone, now), best: streak.best };
}

/** Delete this player, for good. Deleting twice is harmless (false: already gone). This isolate's boards forget them at once. */
export async function deleteAccount(db: D1Database, player: Player): Promise<boolean> {
  const deleted = await deletePlayer(db, player.id);
  if (deleted) publishShownPlayerChange();
  return deleted;
}

/** The app opened: store presence (at most once a minute) and the player's zone after the request's, in the background. */
export function rememberOpened(env: Env, ctx: ExecutionContext, req: Request, player: Player): void {
  if (writesPaused(env)) return;
  const zone = zoneAfterRequest(player.time_zone, requestZone(req), calendarNow());
  ctx.waitUntil(saveLastSeen(env.DB, player, zone, Date.now(), LAST_SEEN_GAP_MS).catch((e) => logFailure("rememberOpened", e)));
}
