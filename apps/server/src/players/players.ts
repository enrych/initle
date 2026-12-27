// The player use cases: who a token is, their profile, their presence, and deleting them.
import { AVATARS, MINUTE_MS, checkName, pick, sha256Hex, suggestName, type Profile, ApiErrorCode } from "@initle/core";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { writesPaused } from "../platform/maintenance";
import type { MayCreate } from "../platform/rate-limits";
import { requestZone } from "../platform/time-zones";
import { forgetAccount, forgetToken } from "./accounts";
import { avatarOf } from "./avatar";
import { publishShownPlayerChange } from "./events";
import { type Player, streakOnOwnDate } from "./player";
import { calendarNow } from "../platform/calendar";
import { deletePlayerByTokenHash, findPlayer, findPlayerByFriendCode, insertPlayer, saveLastSeen, updateProfile } from "./player-repo";
import { zonesAfterRequest } from "./time-zone-change";

export const TOO_MANY = "Too many new players from your network. Try again in a minute.";

/** The new-player backstop refused this device a player: the app plays on as a guest. */
export const tooManyPlayersError = () => new HttpError(429, TOO_MANY, ApiErrorCode.TOO_MANY_PLAYERS);
/** Presence ("active 12m ago") is written at most this often per player. */
const LAST_SEEN_GAP_MS = MINUTE_MS;

/**
 * What POST /api/me may set (validated). `avatar` is the wire name of the emoji picked, one from the set; `hidden` that
 * of "not on the global boards" (show_on_leaderboard = 0).
 */
export type ProfileInput = { name: string; avatar: string; showPhoto?: boolean; hidden?: boolean; reminders?: boolean };

/**
 * The player behind this token, created on the spot (with a suggested name) for a new visitor. Only the HTTP path
 * creates players; rooms just look them up. Null only when `mayCreate` refuses (too many new players from one IP):
 * the request then goes on as a guest.
 */
export async function ensurePlayer(db: D1Database, token: string, mayCreate: MayCreate): Promise<Player | null> {
  const found = await findPlayer(db, token);
  if (found) return found;
  if (!(await mayCreate())) return null;
  return insertPlayer(db, token, { name: suggestName(), emoji: pick(AVATARS), showPhoto: 1, showOnLeaderboard: 1, streakReminders: 1 });
}

/**
 * Create the player for this token with this profile, or update theirs. Throws a 400 for a rejected name and a 429
 * over the new-player limit. `known`: the token's player (or null: none) when the caller already looked it up.
 */
export async function saveProfile(db: D1Database, token: string, input: ProfileInput, mayCreate: MayCreate, known?: Player | null): Promise<Player> {
  const name = checkName(input.name);
  if (!name.ok) throw new HttpError(400, name.message);
  const existing = known !== undefined ? known : await findPlayer(db, token);
  if (existing) return updateOwnProfile(db, existing, { ...input, name: name.text });
  if (!(await mayCreate())) throw tooManyPlayersError();
  return insertPlayer(db, token, {
    name: name.text,
    emoji: input.avatar,
    showPhoto: input.showPhoto === false ? 0 : 1,
    showOnLeaderboard: input.hidden ? 0 : 1,
    streakReminders: input.reminders === false ? 0 : 1,
  });
}

async function updateOwnProfile(db: D1Database, existing: Player, input: ProfileInput): Promise<Player> {
  const profile = {
    name: input.name,
    emoji: input.avatar,
    showPhoto: input.showPhoto === undefined ? existing.show_photo : input.showPhoto ? 1 : 0,
    showOnLeaderboard: input.hidden === undefined ? existing.show_on_leaderboard : input.hidden ? 0 : 1,
    streakReminders: input.reminders === undefined ? existing.streak_reminders : input.reminders ? 1 : 0,
  };
  await updateProfile(db, existing.id, profile, Date.now());
  const updated = {
    ...existing,
    name: profile.name,
    emoji: profile.emoji,
    show_photo: profile.showPhoto,
    show_on_leaderboard: profile.showOnLeaderboard,
    streak_reminders: profile.streakReminders,
  };
  if (isShownDifferently(existing, updated)) publishShownPlayerChange();
  return updated;
}

const isShownDifferently = (before: Player, after: Player) =>
  before.show_on_leaderboard !== after.show_on_leaderboard || before.name !== after.name || before.emoji !== after.emoji || before.show_photo !== after.show_photo;

/** What anyone may see of the player with this friend code, or null. */
export async function publicProfile(db: D1Database, code: string, now = calendarNow()): Promise<Profile | null> {
  const p = await findPlayerByFriendCode(db, code);
  return p ? { id: p.friend_code, name: p.name, avatar: avatarOf(p), streak: streakOnOwnDate(p, now), best: p.best_streak } : null;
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

/** The app opened: store presence (at most once a minute) and the player's zones after the request's, in the background. */
export function rememberOpened(env: Env, ctx: ExecutionContext, req: Request, player: Player): void {
  if (writesPaused(env)) return;
  const zones = zonesAfterRequest(player, requestZone(req), calendarNow());
  ctx.waitUntil(saveLastSeen(env.DB, player, zones, Date.now(), LAST_SEEN_GAP_MS).catch((e) => logFailure("rememberOpened", e)));
}
