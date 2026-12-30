import { FRIEND_CODE_ALPHABET, FRIEND_CODE_LONG_LENGTH, FRIEND_CODE_SHORT_LENGTH, HOUR_MS, randomString, sha256Hex, uuidv7 } from "@initle/core";
import { and, devices, eq, lt, players, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { PLAYER_COLUMNS, type Player, playersAsP } from "./player";
import { type PlayerToken, TokenKind } from "./player-token";
import { saveZone } from "./time-zone-change";

/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * FRIEND_CODE_ALPHABET.length ** FRIEND_CODE_SHORT_LENGTH;
const CODE_CHECK_MS = HOUR_MS;
/** Friend-code clashes retried before giving up. */
const MAX_CREATE_ATTEMPTS = 6;

/** The player `token` names; null for one with none (a new visitor's, an unreadable one, an account since deleted). */
export async function findPlayerByToken(db: D1Database, token: PlayerToken): Promise<Player | null> {
  if (token.kind === TokenKind.ACCOUNT) return findPlayerByAccountId(db, token.accountId);
  if (token.kind === TokenKind.DEVICE) return findPlayerByDeviceToken(db, token.token);
  return null;
}

export async function findPlayerByAccountId(db: D1Database, accountId: string): Promise<Player | null> {
  return (await database(db).select(PLAYER_COLUMNS).from(playersAsP).where(eq(playersAsP.account_id, accountId)).get()) ?? null;
}

/** The player of a device token from before signed tokens, stored hashed in `devices` (dropped in #156). */
async function findPlayerByDeviceToken(db: D1Database, token: string): Promise<Player | null> {
  const hash = await sha256Hex(token);
  const found = await database(db).select(PLAYER_COLUMNS).from(devices).innerJoin(playersAsP, eq(playersAsP.id, devices.player_id)).where(eq(devices.token_hash, hash)).get();
  return found ?? null;
}

export async function findPlayerByFriendCode(db: D1Database, code: string): Promise<Player | null> {
  return (await database(db).select(PLAYER_COLUMNS).from(playersAsP).where(eq(playersAsP.friend_code, code)).get()) ?? null;
}

/** A new player: random friend code (retried on a clash) and a new account id. */
export async function insertPlayer(db: D1Database, name: string): Promise<Player> {
  const length = await friendCodeLength(db);
  const now = Date.now();
  for (let attempt = 1; ; attempt++) {
    const code = randomString(FRIEND_CODE_ALPHABET, length);
    const accountId = uuidv7(now);
    try {
      const id = await insertPlayerRow(db, { code, accountId, now, name });
      return newPlayerRow(id, accountId, code, name);
    } catch (e) {
      if (attempt === MAX_CREATE_ATTEMPTS) throw e;
    }
  }
}

async function insertPlayerRow(db: D1Database, row: { code: string; accountId: string; now: number; name: string }): Promise<number> {
  const { code, accountId, now, name } = row;
  const [inserted] = await database(db)
    .insert(players)
    .values({ account_id: accountId, friend_code: code, name, created_at: now, last_seen_at: now })
    .returning({ id: players.id });
  return inserted!.id;
}

function newPlayerRow(id: number, accountId: string, code: string, name: string): Player {
  return { id, account_id: accountId, friend_code: code, name, photo_url: null, current_streak: 0, best_streak: 0, last_daily_date: null, time_zone: null, signed_in: 0 };
}

let codeLength = { length: FRIEND_CODE_SHORT_LENGTH, checkedAt: 0 };

/**
 * MAX(id) instead of COUNT(*): one index lookup, not a scan of every player (D1 bills rows read). It counts players
 * made, deleted guests too, so it grows codes early rather than late. Checked at most once an hour per isolate, and
 * never again once codes are long.
 */
async function friendCodeLength(db: D1Database): Promise<number> {
  if (codeLength.length === FRIEND_CODE_LONG_LENGTH || Date.now() - codeLength.checkedAt < CODE_CHECK_MS) return codeLength.length;
  const row = await database(db).select({ n: sql<number | null>`MAX(${players.id})` }).from(players).get();
  codeLength = { length: (row?.n ?? 0) >= CODE_GROW_AT ? FRIEND_CODE_LONG_LENGTH : FRIEND_CODE_SHORT_LENGTH, checkedAt: Date.now() };
  return codeLength.length;
}

export async function updateName(db: D1Database, playerId: number, name: string, now: number): Promise<void> {
  await database(db).update(players).set({ name, last_seen_at: now }).where(eq(players.id, playerId));
}

/** Store when the player was last seen, at most once per `minGapMs`, and their zone after this request (time-zone-change.ts). */
export async function saveLastSeen(db: D1Database, player: Player, zone: string | null, now: number, minGapMs: number): Promise<void> {
  const orm = database(db);
  const seen = orm.update(players).set({ last_seen_at: now }).where(and(eq(players.id, player.id), lt(players.last_seen_at, now - minGapMs)));
  await orm.batch([seen, saveZone(orm, player.id, player.time_zone, zone)]);
}

/**
 * Delete this player, for good: one statement, and the foreign keys (ON DELETE CASCADE) remove its sign-ins, friends
 * (both ways), push subscriptions and room invites, and what the game kept for it. False when it was already gone.
 */
export async function deletePlayer(db: D1Database, playerId: number): Promise<boolean> {
  const gone = await database(db).delete(players).where(eq(players.id, playerId)).returning({ id: players.id });
  return gone.length > 0;
}
