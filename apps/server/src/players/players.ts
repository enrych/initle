// The player use cases: who a token is, their profile, their presence, and deleting them.
import { AVATARS, MINUTE_MS, checkName, pick, sha256Hex, suggestName, type Profile, ApiErrorCode } from "@initle/core";
import { HttpError } from "../platform/errors";
import { writesPaused } from "../platform/maintenance";
import type { MayCreate } from "../platform/rate-limits";
import { requestZone } from "../platform/time-zones";
import { forgetAccount, forgetToken } from "./accounts";
import { publishShownPlayerChange } from "./events";
import { type Player, streakOnOwnDate } from "./player";
import { deletePlayerByTokenHash, findPlayer, findPlayerByFriendCode, insertPlayer, saveLastSeen, saveTimeZone, updateProfile } from "./player-repo";
import { calendarNow } from "../platform/calendar";

export const TOO_MANY = "Too many new players from your network. Try again in a minute.";

/** The new-player backstop refused this device a player: the app plays on as a guest. */
export const tooManyPlayersError = () => new HttpError(429, TOO_MANY, ApiErrorCode.TOO_MANY_PLAYERS);
/** Presence ("active 12m ago") is written at most this often per player. */
const LAST_SEEN_GAP_MS = MINUTE_MS;

/** What POST /api/me may set (validated: an avatar from the set). `hidden` is the wire name of "not on the global boards" (show_on_leaderboard = 0). */
export type ProfileInput = { name: string; avatar: string; hidden?: boolean; reminders?: boolean };

/**
 * The player behind this token, created on the spot (with a suggested name) for a new visitor. Only the HTTP path
 * creates players; rooms just look them up. Null only when `mayCreate` refuses (too many new players from one IP):
 * the request then goes on as a guest.
 */
export async function ensurePlayer(db: D1Database, token: string, mayCreate: MayCreate): Promise<Player | null> {
  const found = await findPlayer(db, token);
  if (found) return found;
  if (!(await mayCreate())) return null;
  return insertPlayer(db, token, { name: suggestName(), avatar: pick(AVATARS), showOnLeaderboard: 1, streakReminders: 1 });
}

/**
 * Create the player for this token with this profile, or update theirs. Throws a 400 for a rejected name and a 429
 * over the new-player limit. `known`: the token's player (or null: none) when the caller already looked it up.
 */
export async function saveProfile(db: D1Database, token: string, input: ProfileInput, mayCreate: MayCreate, known?: Player | null): Promise<Player> {
  const name = checkName(input.name);
  if (!name.ok) throw new HttpError(400, name.message);
  const { avatar } = input;
  const existing = known !== undefined ? known : await findPlayer(db, token);
  if (existing) return updateOwnProfile(db, existing, { ...input, name: name.text, avatar });
  if (!(await mayCreate())) throw tooManyPlayersError();
  return insertPlayer(db, token, { name: name.text, avatar, showOnLeaderboard: input.hidden ? 0 : 1, streakReminders: input.reminders === false ? 0 : 1 });
}

async function updateOwnProfile(db: D1Database, existing: Player, input: ProfileInput): Promise<Player> {
  const profile = {
    name: input.name,
    avatar: input.avatar,
    showOnLeaderboard: input.hidden === undefined ? existing.show_on_leaderboard : input.hidden ? 0 : 1,
    streakReminders: input.reminders === undefined ? existing.streak_reminders : input.reminders ? 1 : 0,
  };
  await updateProfile(db, existing.id, profile, Date.now());
  const updated = { ...existing, name: profile.name, avatar: profile.avatar, show_on_leaderboard: profile.showOnLeaderboard, streak_reminders: profile.streakReminders };
  if (isShownDifferently(existing, updated)) publishShownPlayerChange();
  return updated;
}

const isShownDifferently = (before: Player, after: Player) =>
  before.show_on_leaderboard !== after.show_on_leaderboard || before.name !== after.name || before.avatar !== after.avatar;

/** What anyone may see of the player with this friend code, or null. */
export async function publicProfile(db: D1Database, code: string, now = calendarNow()): Promise<Profile | null> {
  const p = await findPlayerByFriendCode(db, code);
  return p ? { id: p.friend_code, name: p.name, avatar: p.avatar, streak: streakOnOwnDate(p, now), best: p.best_streak } : null;
}

/**
 * Delete the player behind this token, for good. Deleting twice is harmless (null: no player). This isolate forgets
 * the account and its boards at once; other isolates' caches expire on their own.
 */
export async function deleteAccount(db: D1Database, token: string): Promise<string | null> {
  const hash = await sha256Hex(token);
  const accountId = await deletePlayerByTokenHash(db, hash);
  forgetToken(hash);
  if (!accountId) return null;
  forgetAccount(accountId);
  publishShownPlayerChange();
  return accountId;
}

/** Store the zone this request names as the player's, in the background, when it changed (first visit, travel). */
export function rememberZone(env: Env, ctx: ExecutionContext, req: Request, player: Player | null | undefined): void {
  const zone = requestZone(req);
  if (!player || !zone || zone === player.time_zone || writesPaused(env)) return;
  ctx.waitUntil(saveTimeZone(env.DB, player.id, zone).catch((e) => console.error("rememberZone", e)));
}

/** The app opened: store presence and the request's zone in the background (at most once a minute, or on a new zone). */
export function rememberOpened(env: Env, ctx: ExecutionContext, req: Request, player: Player): void {
  if (writesPaused(env)) return;
  ctx.waitUntil(saveLastSeen(env.DB, player.id, Date.now(), requestZone(req), LAST_SEEN_GAP_MS).catch((e) => console.error("rememberOpened", e)));
}
