// Signing in: a player links sign-in identities (Google) and uses them to bring their player (name, avatar, friends,
// streaks, results) to any device.
// Each provider lives in its own module and only has to turn a login into a stable account id (`subject`);
// everything after that is shared here.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER, sha256Hex, type SignInProvider } from "@initle/core";
import { QueryBuilder, and, devices, eq, identities, ne, notExists, players, pushSubscriptions, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { forgetToken } from "../players/accounts";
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
 * Point the device whose token hashes to `hash` at `playerId`. The device's old profile is removed only
 * if nothing else can sign into it (another device, or any saved sign-in), and its friends, results, push and invites
 * go with it (foreign keys cascade). When it is removed, returns the
 * merge of its account into `playerId`'s, so analytics can join their histories.
 */
export async function linkTokenHash(db: D1Database, hash: string, playerId: number): Promise<Merge | null> {
  const orm = database(db);
  const old = await orm
    .select({ player_id: devices.player_id, account_id: players.account_id })
    .from(devices)
    .innerJoin(players, eq(players.id, devices.player_id))
    .where(eq(devices.token_hash, hash))
    .get();
  const pointDevice = orm
    .insert(devices)
    .values({ token_hash: hash, player_id: playerId, created_at: Date.now() })
    .onConflictDoUpdate({ target: devices.token_hash, set: { player_id: sql`excluded.player_id` } });
  const switching = old && old.player_id !== playerId;
  if (!switching) {
    await pointDevice;
    forgetToken(hash);
    return null;
  }
  const [, removedGuest] = await orm.batch([pointDevice, deleteOrphanedGuest(orm, old.player_id, hash)]);
  forgetToken(hash);
  // A guest that lives on (another device, its own sign-in) stays its own account: no merge.
  if (!removedGuest.meta.changes) return null;
  const into = await orm.select({ account_id: players.account_id }).from(players).where(eq(players.id, playerId)).get();
  return into ? { from: old.account_id, into: into.account_id } : null;
}

/** Delete the guest player `guestId` unless something else can still sign into it: another device, or a saved sign-in. */
function deleteOrphanedGuest(orm: Database, guestId: number, hash: string) {
  const query = new QueryBuilder();
  const otherDevice = query.select({ one: sql`1` }).from(devices).where(and(eq(devices.player_id, guestId), ne(devices.token_hash, hash)));
  const signIn = query.select({ one: sql`1` }).from(identities).where(eq(identities.player_id, guestId));
  return orm.delete(players).where(and(eq(players.id, guestId), notExists(otherDevice), notExists(signIn)));
}

/**
 * The one rule for every provider: an account seen before switches this device to its player;
 * a new account is saved to the player this device has now.
 */
export async function signInWith(db: D1Database, provider: SignInProvider, subject: string, tokenHash: string): Promise<{ result: "ok" | "failed"; merge?: Merge | null }> {
  const orm = database(db);
  const owner = await findIdentityOwner(orm, provider, subject);
  if (owner) return { result: "ok", merge: await linkTokenHash(db, tokenHash, owner.player_id) };
  const mine = await orm.select({ player_id: devices.player_id }).from(devices).where(eq(devices.token_hash, tokenHash)).get();
  if (!mine) return { result: "failed" };
  await orm.insert(identities).values({ provider, subject, player_id: mine.player_id, created_at: Date.now() }).onConflictDoNothing();
  // Someone may have saved the same account a moment earlier: then this device follows them.
  const saved = await findIdentityOwner(orm, provider, subject);
  if (!saved) return { result: "failed" };
  return { result: "ok", merge: saved.player_id !== mine.player_id ? await linkTokenHash(db, tokenHash, saved.player_id) : null };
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
