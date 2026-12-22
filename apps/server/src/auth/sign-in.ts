// Signing in: a player links sign-in identities (Google) and uses them to bring their player (name, avatar, friends,
// streaks, results) to any device.
// Each provider lives in its own module and only has to turn a login into a stable account id (`subject`);
// everything after that is shared here.
import { PAGE_HOST_HEADER, PAGE_PROTO_HEADER, sha256Hex, type SignInProvider } from "@initle/core";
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
  const old = await db
    .prepare("SELECT t.player_id, p.account_id FROM devices t JOIN players p ON p.id = t.player_id WHERE t.token_hash = ?")
    .bind(hash)
    .first<{ player_id: number; account_id: string }>();
  const stmts = [
    db
      .prepare("INSERT INTO devices (token_hash, player_id, created_at) VALUES (?, ?, ?) ON CONFLICT(token_hash) DO UPDATE SET player_id = excluded.player_id")
      .bind(hash, playerId, Date.now()),
  ];
  const switching = old && old.player_id !== playerId;
  if (switching) {
    stmts.push(
      db
        .prepare(
          "DELETE FROM players WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM devices WHERE player_id = ?1 AND token_hash != ?2) AND NOT EXISTS (SELECT 1 FROM identities WHERE player_id = ?1)",
        )
        .bind(old.player_id, hash),
    );
  }
  const [, removedGuest] = await db.batch(stmts);
  forgetToken(hash);
  // A guest that lives on (another device, its own sign-in) stays its own account: no merge.
  if (!switching || !removedGuest?.meta.changes) return null;
  const into = await db.prepare("SELECT account_id FROM players WHERE id = ?").bind(playerId).first<{ account_id: string }>();
  return into ? { from: old.account_id, into: into.account_id } : null;
}

/**
 * The one rule for every provider: an account seen before switches this device to its player;
 * a new account is saved to the player this device has now.
 */
export async function signInWith(db: D1Database, provider: SignInProvider, subject: string, tokenHash: string): Promise<{ result: "ok" | "failed"; merge?: Merge | null }> {
  const owner = await db.prepare("SELECT player_id FROM identities WHERE provider = ? AND subject = ?").bind(provider, subject).first<{ player_id: number }>();
  if (owner) return { result: "ok", merge: await linkTokenHash(db, tokenHash, owner.player_id) };
  const mine = await db.prepare("SELECT player_id FROM devices WHERE token_hash = ?").bind(tokenHash).first<{ player_id: number }>();
  if (!mine) return { result: "failed" };
  await db
    .prepare("INSERT OR IGNORE INTO identities (provider, subject, player_id, created_at) VALUES (?, ?, ?, ?)")
    .bind(provider, subject, mine.player_id, Date.now())
    .run();
  // Someone may have saved the same account a moment earlier: then this device follows them.
  const saved = await db.prepare("SELECT player_id FROM identities WHERE provider = ? AND subject = ?").bind(provider, subject).first<{ player_id: number }>();
  if (!saved) return { result: "failed" };
  return { result: "ok", merge: saved.player_id !== mine.player_id ? await linkTokenHash(db, tokenHash, saved.player_id) : null };
}

/**
 * Sign this device out. The player and its saved sign-ins stay; the device starts again as a guest.
 * The browser's push subscription (if the page sent it) goes too, so the next player here doesn't get these invites.
 */
export async function signOut(db: D1Database, token: string, push?: { playerId: number; endpoint: string }) {
  const hash = await sha256Hex(token);
  forgetToken(hash);
  const stmts = [db.prepare("DELETE FROM devices WHERE token_hash = ?").bind(hash)];
  if (push) stmts.push(db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND player_id = ?").bind(push.endpoint, push.playerId));
  await db.batch(stmts);
}

/** Which sign-ins this player has saved. */
export async function linkedProviders(db: D1Database, me: Player): Promise<SignInProvider[]> {
  const { results } = await db.prepare("SELECT DISTINCT provider FROM identities WHERE player_id = ? ORDER BY provider").bind(me.id).all<{ provider: SignInProvider }>();
  return (results ?? []).map((r) => r.provider);
}
