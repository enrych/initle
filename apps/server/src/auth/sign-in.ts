// Signing in: a player links sign-in identities (Google) and uses them to bring their player (name, avatar, friends,
// streaks, results) to any device.
// Each provider lives in its own module and only has to turn a login into a stable account id (`subject`);
// everything after that is shared here.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER, type PendingSignIn, sha256Hex, type SignInProvider } from "@initle/core";
import { QueryBuilder, type SQLiteColumn, alias, and, dailyResults, devices, eq, exists, friends, identities, ne, notExists, or, players, pushSubscriptions, soloProgress, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { forgetToken } from "../players/accounts";
import { carriedFriendCount, moveFriends } from "../players/friends";
import { streakOnOwnDate } from "../players/player";
import type { Player } from "../players/player";

/** A guest account folded into a signed-in one (analytics aliases `from` to `into`). Account ids, not friend codes. */
export type Merge = { from: string; into: string };

const DEV_HOST = /^(initle\.[a-z0-9-]+\.workers\.dev|localhost|127\.0\.0\.1)$/;

/**
 * The page's own origin, as the browser reports it.
 * wrangler dev rewrites any header holding the local origin to the route host, so the page also sends its
 * host and protocol separately. Callers that redirect must still check the result against an exact list.
 * Any other host becomes the production origin (`productionHost`, the PRODUCTION_HOST var); callers must not run without one.
 */
export function pageOrigin(req: Request, productionHost: string): string {
  const host = req.headers.get(PAGE_HOST_HEADER);
  const proto = req.headers.get(PAGE_PROTO_HEADER) === "http:" ? "http:" : "https:";
  const raw = host ? `${proto}//${host}` : (req.headers.get("origin") ?? new URL(req.url).origin);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    url = new URL(req.url);
  }
  if (url.hostname !== productionHost && !DEV_HOST.test(url.hostname)) url = new URL(`https://${productionHost}`);
  return url.origin;
}

/**
 * Point the device whose token hashes to `hash` at `playerId`. When that leaves the device's old player with no way in
 * (no other device, no saved sign-in), it is a guest folded into `playerId` in one batch: its friends move over, and
 * the guest is deleted with the rest of its data (foreign keys cascade); `playerId`'s own history stays as it is.
 * Returns that merge, so analytics can join their histories; null when nothing was merged.
 */
export async function linkTokenHash(db: D1Database, hash: string, playerId: number): Promise<Merge | null> {
  const orm = database(db);
  return switchDevice(orm, hash, playerId, await findDeviceSwitch(orm, hash, playerId));
}

async function switchDevice(orm: Database, hash: string, playerId: number, device: DeviceSwitch | undefined): Promise<Merge | null> {
  const pointDevice = pointDeviceAt(orm, hash, playerId);
  // A guest that lives on (another device, its own sign-in) stays its own account: no merge.
  if (!device || device.player_id === playerId || device.guest_in_use) {
    await pointDevice;
    forgetToken(hash);
    return null;
  }
  const guestId = device.player_id;
  const results = await orm.batch([pointDevice, ...moveFriends(orm, guestId, playerId), deleteOrphanedGuest(orm, guestId, hash)]);
  forgetToken(hash);
  if (!results.at(-1)?.meta.changes) return null;
  return { from: device.account_id, into: device.into_account_id };
}

type DeviceSwitch = NonNullable<Awaited<ReturnType<typeof findDeviceSwitch>>>;

/** Switching would merge the device's guest into `playerId`, and the guest has something to lose: friends, or Daily or Solo games. */
const isMergeWithProgress = (device: DeviceSwitch | undefined, playerId: number) =>
  device !== undefined && device.player_id !== playerId && !device.guest_in_use && device.guest_has_progress;

/**
 * The player the device with this token hash has now, its account id, whether anything else can still sign into
 * it, whether it has friends or games, and the account id of `playerId` it switches to. Null for a device not seen before.
 */
function findDeviceSwitch(orm: Database, hash: string, playerId: number) {
  const query = new QueryBuilder();
  const into = alias(players, "into");
  const intoAccountId = query.select({ account_id: into.account_id }).from(into).where(eq(into.id, playerId));
  return orm
    .select({
      player_id: devices.player_id,
      account_id: players.account_id,
      guest_in_use: sql<boolean>`NOT ${isOrphanedGuest(devices.player_id, hash)}`.mapWith(Boolean),
      guest_has_progress: sql<boolean>`${hasProgress(devices.player_id)}`.mapWith(Boolean),
      into_account_id: sql<string>`${intoAccountId}`,
    })
    .from(devices)
    .innerJoin(players, eq(players.id, devices.player_id))
    .where(eq(devices.token_hash, hash))
    .get();
}

const pointDeviceAt = (orm: Database, hash: string, playerId: number) =>
  orm
    .insert(devices)
    .values({ token_hash: hash, player_id: playerId, created_at: Date.now() })
    .onConflictDoUpdate({ target: devices.token_hash, set: { player_id: sql`excluded.player_id` } });

/** Nothing but the device with this token hash can sign into the player `guestId`: no other device, no saved sign-in. */
function isOrphanedGuest(guestId: number | SQLiteColumn, hash: string) {
  const query = new QueryBuilder();
  const otherDevice = alias(devices, "other_device");
  const signIn = alias(identities, "sign_in");
  const otherDevices = query.select({ one: sql`1` }).from(otherDevice).where(and(eq(otherDevice.player_id, guestId), ne(otherDevice.token_hash, hash)));
  const signIns = query.select({ one: sql`1` }).from(signIn).where(eq(signIn.player_id, guestId));
  return and(notExists(otherDevices), notExists(signIns))!;
}

/** The player has friends, or a Daily or Solo game. */
function hasProgress(playerId: SQLiteColumn) {
  const query = new QueryBuilder();
  const friend = query.select({ one: sql`1` }).from(friends).where(eq(friends.player_id, playerId));
  const daily = query.select({ one: sql`1` }).from(dailyResults).where(eq(dailyResults.player_id, playerId));
  const solo = query.select({ one: sql`1` }).from(soloProgress).where(eq(soloProgress.player_id, playerId));
  return or(exists(friend), exists(daily), exists(solo))!;
}

/**
 * Delete the guest player `guestId` unless something else can still sign into it. Checked again here, in the batch:
 * a sign-in saved to the guest since it was read keeps it.
 */
const deleteOrphanedGuest = (orm: Database, guestId: number, hash: string) => orm.delete(players).where(and(eq(players.id, guestId), isOrphanedGuest(guestId, hash)));

/** A sign-in's outcome; "confirm": the device's guest has progress the merge would lose, so the player is asked first. */
export type SignInOutcome = { result: "ok"; merge: Merge | null } | { result: "failed" | "expired" } | { result: "confirm"; guestId: number };

/**
 * The one rule for every provider: an account seen before switches this device to its player (asking first when
 * that merges a guest with progress); a new account is saved to the player this device has now.
 */
export async function signInWith(db: D1Database, provider: SignInProvider, subject: string, tokenHash: string): Promise<SignInOutcome> {
  const orm = database(db);
  const owner = await findIdentityOwner(orm, provider, subject);
  if (owner) {
    const device = await findDeviceSwitch(orm, tokenHash, owner.player_id);
    if (isMergeWithProgress(device, owner.player_id)) return { result: "confirm", guestId: device!.player_id };
    return { result: "ok", merge: await switchDevice(orm, tokenHash, owner.player_id, device) };
  }
  const mine = await orm.select({ player_id: devices.player_id }).from(devices).where(eq(devices.token_hash, tokenHash)).get();
  if (!mine) return { result: "failed" };
  await orm.insert(identities).values({ provider, subject, player_id: mine.player_id, created_at: Date.now() }).onConflictDoNothing();
  // Someone may have saved the same account a moment earlier: then this device follows them.
  const saved = await findIdentityOwner(orm, provider, subject);
  if (!saved) return { result: "failed" };
  return { result: "ok", merge: saved.player_id !== mine.player_id ? await linkTokenHash(db, tokenHash, saved.player_id) : null };
}

/**
 * The player said yes: switch this device to the account and merge its guest `guestId`. "expired" when that no
 * longer holds: the account is gone, or the device has left that guest (already merged, signed in elsewhere).
 */
export async function confirmSignIn(db: D1Database, provider: SignInProvider, subject: string, tokenHash: string, guestId: number): Promise<SignInOutcome> {
  const orm = database(db);
  const owner = await findIdentityOwner(orm, provider, subject);
  if (!owner) return { result: "expired" };
  const device = await findDeviceSwitch(orm, tokenHash, owner.player_id);
  if (device?.player_id !== guestId) return { result: "expired" };
  return { result: "ok", merge: await switchDevice(orm, tokenHash, owner.player_id, device) };
}

/** What the player is asked about: the account `subject` signs into, and how many friends of `guestId` would move into it. Null when the account is gone. */
export async function describePendingSignIn(db: D1Database, provider: SignInProvider, subject: string, guestId: number): Promise<PendingSignIn | null> {
  const orm = database(db);
  const account = await orm
    .select({ id: players.id, name: players.name, avatar: players.avatar, cur_streak: players.cur_streak, last_played_date: players.last_played_date, time_zone: players.time_zone })
    .from(identities)
    .innerJoin(players, eq(players.id, identities.player_id))
    .where(and(eq(identities.provider, provider), eq(identities.subject, subject)))
    .get();
  if (!account) return null;
  const [carried] = await carriedFriendCount(orm, guestId, account.id);
  return { account: { name: account.name, avatar: account.avatar, streak: streakOnOwnDate(account, Date.now()) }, friends: carried?.n ?? 0 };
}

const findIdentityOwner = (orm: Database, provider: SignInProvider, subject: string) =>
  orm
    .select({ player_id: identities.player_id })
    .from(identities)
    .where(and(eq(identities.provider, provider), eq(identities.subject, subject)))
    .get();

/**
 * Sign this device out. The player and its saved sign-ins stay; the device starts again as a guest.
 * The browser's push subscription (if the page sent it) goes too, so the next player here doesn't get these invites.
 */
export async function signOut(db: D1Database, token: string, push?: { playerId: number; endpoint: string }) {
  const hash = await sha256Hex(token);
  forgetToken(hash);
  const orm = database(db);
  const forgetDevice = orm.delete(devices).where(eq(devices.token_hash, hash));
  if (!push) return void (await forgetDevice);
  await orm.batch([forgetDevice, orm.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, push.endpoint), eq(pushSubscriptions.player_id, push.playerId)))]);
}

/** Which sign-ins this player has saved. */
export async function linkedProviders(db: D1Database, me: Player): Promise<SignInProvider[]> {
  const rows = await database(db).selectDistinct({ provider: identities.provider }).from(identities).where(eq(identities.player_id, me.id)).orderBy(identities.provider);
  return rows.map((r) => r.provider as SignInProvider);
}
