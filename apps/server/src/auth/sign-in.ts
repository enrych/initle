// Signing in: a player links sign-in identities (Google) and uses them to bring their player (name, avatar, friends,
// streaks, results) to any device. A device is whoever its token names, so signing in to another player hands the
// device that player's token.
// Each provider lives in its own module and only has to turn a login into a stable account id (`subject`);
// everything after that is shared here.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER, type PendingSignIn, type SignInProvider } from "@initle/core";
import { QueryBuilder, type SQLiteColumn, alias, and, dailyGames, eq, exists, friends, identities, notExists, or, players, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { photoColumns } from "../players/photo";
import { carriedFriendCount, moveFriends } from "../players/friends";
import { loadStreak, streakOnOwnDate } from "../daily/streak";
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

/** The account a sign-in leaves the device playing as, and the player saved to it: who signs in, and who a guest merges into. */
type Account = { player_id: number; account_id: string };

/** A sign-in's outcome. "ok": the device now plays as `accountId`; "confirm": its guest has progress the merge would lose, so the player is asked first. */
export type SignInOutcome = { result: "ok"; accountId: string; merge: Merge | null } | { result: "failed" | "expired" } | { result: "confirm"; guestId: number };

/**
 * The one rule for every provider: an account seen before becomes the device's player (asking first when that merges
 * a guest with progress); a new account is saved to the player the device has now, the one with account id `deviceAccountId`.
 */
export async function signInWith(db: D1Database, provider: SignInProvider, subject: string, deviceAccountId: string): Promise<SignInOutcome> {
  const orm = database(db);
  const owner = await findIdentityOwner(orm, provider, subject);
  const device = await findDeviceSwitch(orm, deviceAccountId);
  if (owner) {
    if (isMergeWithProgress(device, owner.player_id)) return { result: "confirm", guestId: device!.player_id };
    return switchDevice(orm, device, owner);
  }
  if (!device) return { result: "failed" };
  await orm.insert(identities).values({ provider, subject, player_id: device.player_id, created_at: Date.now() }).onConflictDoNothing();
  // Someone may have saved the same account a moment earlier: then this device follows them.
  const saved = await findIdentityOwner(orm, provider, subject);
  if (!saved) return { result: "failed" };
  return switchDevice(orm, device, saved);
}

/**
 * The player said yes: the device, still the guest with account id `guestAccountId`, becomes the account and its
 * guest is merged into it. "expired" when that no longer holds: the account or the guest is gone.
 */
export async function confirmSignIn(db: D1Database, provider: SignInProvider, subject: string, guestAccountId: string): Promise<SignInOutcome> {
  const orm = database(db);
  const owner = await findIdentityOwner(orm, provider, subject);
  if (!owner) return { result: "expired" };
  const device = await findDeviceSwitch(orm, guestAccountId);
  if (!device) return { result: "expired" };
  return switchDevice(orm, device, owner);
}

/**
 * The device becomes `owner`. When that leaves its old player with no way in (no saved sign-in: a guest only ever
 * has the one device), it is a guest folded into `owner` in one batch: its friends move over, and the guest is
 * deleted with the rest of its data (foreign keys cascade); `owner`'s own history stays as it is. The merge is
 * returned so analytics can join their histories.
 */
async function switchDevice(orm: Database, device: DeviceSwitch | undefined, owner: Account): Promise<SignInOutcome> {
  const signedIn = { result: "ok", accountId: owner.account_id } as const;
  // A guest that lives on (its own sign-in) stays its own account: no merge.
  if (!device || device.player_id === owner.player_id || device.guest_in_use) return { ...signedIn, merge: null };
  const [moveIn, moveBack] = moveFriends(orm, device.player_id, owner.player_id);
  const results = await orm.batch([moveIn, moveBack, deleteGuestWithoutSignIn(orm, device.player_id)]);
  if (!results.at(-1)?.meta.changes) return { ...signedIn, merge: null };
  return { ...signedIn, merge: { from: device.account_id, into: owner.account_id } };
}

type DeviceSwitch = NonNullable<Awaited<ReturnType<typeof findDeviceSwitch>>>;

/** Switching would merge the device's guest into `playerId`, and the guest has something to lose: friends, or a Daily played. */
const isMergeWithProgress = (device: DeviceSwitch | undefined, playerId: number) =>
  device !== undefined && device.player_id !== playerId && !device.guest_in_use && device.guest_has_progress;

/**
 * The device's player now (account id `accountId`), whether anything else can still sign into it, and whether it has
 * friends or has played a Daily. Undefined when that player is gone.
 */
function findDeviceSwitch(orm: Database, accountId: string) {
  return orm
    .select({
      player_id: players.id,
      account_id: players.account_id,
      guest_in_use: sql<boolean>`NOT ${hasNoSignIn(players.id)}`.mapWith(Boolean),
      guest_has_progress: sql<boolean>`${hasProgress()}`.mapWith(Boolean),
    })
    .from(players)
    .where(eq(players.account_id, accountId))
    .get();
}

/** The player `guestId` has no saved sign-in. */
function hasNoSignIn(guestId: number | SQLiteColumn) {
  const signIn = alias(identities, "sign_in");
  return notExists(new QueryBuilder().select({ one: sql`1` }).from(signIn).where(eq(signIn.player_id, guestId)));
}

/** The `players` row being read has friends, or has played a Daily (a streak, alive or not). */
function hasProgress() {
  const friend = new QueryBuilder().select({ one: sql`1` }).from(friends).where(eq(friends.player_id, players.id));
  const game = new QueryBuilder().select({ one: sql`1` }).from(dailyGames).where(eq(dailyGames.player_id, players.id));
  return or(exists(friend), exists(game))!;
}

/** Delete the guest player `guestId` unless it has a saved sign-in. Checked again here, in the batch: a sign-in saved to the guest since it was read keeps it. */
const deleteGuestWithoutSignIn = (orm: Database, guestId: number) => orm.delete(players).where(and(eq(players.id, guestId), hasNoSignIn(guestId)));

/** What the player is asked about: the account `subject` signs into, and how many friends of `guestId` would move into it. Null when the account is gone. */
export async function describePendingSignIn(db: D1Database, provider: SignInProvider, subject: string, guestId: number): Promise<PendingSignIn | null> {
  const orm = database(db);
  const account = await orm
    .select({ id: players.id, name: players.name, ...photoColumns(players), time_zone: players.time_zone })
    .from(identities)
    .innerJoin(players, eq(players.id, identities.player_id))
    .where(and(eq(identities.provider, provider), eq(identities.subject, subject)))
    .get();
  if (!account) return null;
  const [[carried], streak] = await Promise.all([carriedFriendCount(orm, guestId, account.id), loadStreak(orm, account.id)]);
  return { account: { name: account.name, photoUrl: account.photo_url, streak: streakOnOwnDate(streak, account.time_zone, Date.now()) }, friends: carried?.n ?? 0 };
}

const findIdentityOwner = (orm: Database, provider: SignInProvider, subject: string): Promise<Account | undefined> =>
  orm
    .select({ player_id: players.id, account_id: players.account_id })
    .from(identities)
    .innerJoin(players, eq(players.id, identities.player_id))
    .where(and(eq(identities.provider, provider), eq(identities.subject, subject)))
    .get();

/** Which sign-ins this player has saved. */
export async function linkedProviders(db: D1Database, me: Player): Promise<SignInProvider[]> {
  const rows = await database(db).selectDistinct({ provider: identities.provider }).from(identities).where(eq(identities.player_id, me.id)).orderBy(identities.provider);
  return rows.map((r) => r.provider);
}
