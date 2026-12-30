import { FRIEND_CODE_ALPHABET, FRIEND_CODE_LONG_LENGTH, FRIEND_CODE_SHORT_LENGTH, HOUR_MS, randomString, sha256Hex, uuidv7 } from "@initle/core";
import { QueryBuilder, and, devices, eq, lt, players, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { PLAYER_COLUMNS, type Player, playersAsP } from "./player";
import { saveZone } from "./time-zone-change";

/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * FRIEND_CODE_ALPHABET.length ** FRIEND_CODE_SHORT_LENGTH;
const CODE_CHECK_MS = HOUR_MS;
/** Friend-code clashes retried before giving up. */
const MAX_CREATE_ATTEMPTS = 6;

export async function findPlayer(db: D1Database, token: string): Promise<Player | null> {
  const hash = await sha256Hex(token);
  const found = await database(db).select(PLAYER_COLUMNS).from(devices).innerJoin(playersAsP, eq(playersAsP.id, devices.player_id)).where(eq(devices.token_hash, hash)).get();
  return found ?? null;
}

export async function findPlayerByFriendCode(db: D1Database, code: string): Promise<Player | null> {
  return (await database(db).select(PLAYER_COLUMNS).from(playersAsP).where(eq(playersAsP.friend_code, code)).get()) ?? null;
}

/**
 * A new player for this token: random friend code (retried on a clash), new account id, in one transaction with its
 * device row. If a parallel request registered the token first, that player is returned instead.
 */
export async function insertPlayer(db: D1Database, token: string, name: string): Promise<Player> {
  const hash = await sha256Hex(token);
  const length = await friendCodeLength(db);
  const now = Date.now();
  for (let attempt = 1; ; attempt++) {
    const code = randomString(FRIEND_CODE_ALPHABET, length);
    const accountId = uuidv7(now);
    try {
      const id = await insertPlayerWithDevice(db, { hash, code, accountId, now, name });
      return newPlayerRow(id, accountId, code, name);
    } catch (e) {
      // A clash on the friend code: try another. A token registered by a parallel request: that player.
      const raced = await findPlayer(db, token);
      if (raced) return raced;
      if (attempt === MAX_CREATE_ATTEMPTS) throw e;
    }
  }
}

async function insertPlayerWithDevice(
  db: D1Database,
  row: { hash: string; code: string; accountId: string; now: number; name: string },
): Promise<number> {
  const { hash, code, accountId, now, name } = row;
  const orm = database(db);
  const newPlayer = {
    account_id: accountId,
    friend_code: code,
    name,
    created_at: now,
    last_seen_at: now,
  };
  const playerByAccount = new QueryBuilder()
    .select({ token_hash: sql`${hash}`.as("token_hash"), player_id: players.id, created_at: sql`${now}`.as("created_at") })
    .from(players)
    .where(eq(players.account_id, accountId));
  // One transaction: a token already taken (a parallel request) leaves no player behind.
  const [inserted] = await orm.batch([orm.insert(players).values(newPlayer).returning({ id: players.id }), orm.insert(devices).select(playerByAccount)]);
  return inserted[0]!.id;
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
 * Delete the player behind this token hash, for good: one statement, and the foreign keys (ON DELETE CASCADE) remove
 * its devices, sign-ins, friends (both ways), push subscriptions and room invites, and what the game kept for it.
 * Returns the deleted account id, or null when the token has no player.
 */
export async function deletePlayerByTokenHash(db: D1Database, hash: string): Promise<string | null> {
  const playerOfToken = new QueryBuilder().select({ player_id: devices.player_id }).from(devices).where(eq(devices.token_hash, hash));
  const [gone] = await database(db).delete(players).where(eq(players.id, playerOfToken)).returning({ account_id: players.account_id });
  return gone?.account_id ?? null;
}
