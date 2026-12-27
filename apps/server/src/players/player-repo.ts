import { FRIEND_CODE_ALPHABET, FRIEND_CODE_LONG_LENGTH, FRIEND_CODE_SHORT_LENGTH, HOUR_MS, randomString, sha256Hex, uuidv7 } from "@initle/core";
import { QueryBuilder, and, devices, eq, isNull, lt, lte, or, players, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { PLAYER_COLUMNS, type Player, TIME_ZONE_CHANGE_GAP_MS, playersAsP } from "./player";

/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * FRIEND_CODE_ALPHABET.length ** FRIEND_CODE_SHORT_LENGTH;
const CODE_CHECK_MS = HOUR_MS;
/** Friend-code clashes retried before giving up. */
const MAX_CREATE_ATTEMPTS = 6;

export type NewPlayer = { name: string; emoji: string; showPhoto: number; showOnLeaderboard: number; streakReminders: number };
export type Profile = { name: string; emoji: string; showPhoto: number; showOnLeaderboard: number; streakReminders: number };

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
export async function insertPlayer(db: D1Database, token: string, fields: NewPlayer): Promise<Player> {
  const hash = await sha256Hex(token);
  const length = await friendCodeLength(db);
  const now = Date.now();
  for (let attempt = 1; ; attempt++) {
    const code = randomString(FRIEND_CODE_ALPHABET, length);
    const accountId = uuidv7(now);
    try {
      const id = await insertPlayerWithDevice(db, { hash, code, accountId, now, fields });
      return newPlayerRow(id, accountId, code, fields);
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
  row: { hash: string; code: string; accountId: string; now: number; fields: NewPlayer },
): Promise<number> {
  const { hash, code, accountId, now, fields } = row;
  const orm = database(db);
  const newPlayer = {
    account_id: accountId,
    friend_code: code,
    name: fields.name,
    avatar: fields.emoji,
    show_photo: fields.showPhoto,
    show_on_leaderboard: fields.showOnLeaderboard,
    streak_reminders: fields.streakReminders,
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

function newPlayerRow(id: number, accountId: string, code: string, fields: NewPlayer): Player {
  return {
    id,
    account_id: accountId,
    friend_code: code,
    name: fields.name,
    emoji: fields.emoji,
    show_photo: fields.showPhoto,
    photo_url: null,
    show_on_leaderboard: fields.showOnLeaderboard,
    cur_streak: 0,
    best_streak: 0,
    last_played_date: null,
    time_zone: null,
    time_zone_changed_at: null,
    streak_reminders: fields.streakReminders,
    signed_in: 0,
  };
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

export async function updateProfile(db: D1Database, playerId: number, profile: Profile, now: number): Promise<void> {
  await database(db)
    .update(players)
    .set({ name: profile.name, avatar: profile.emoji, show_photo: profile.showPhoto, show_on_leaderboard: profile.showOnLeaderboard, streak_reminders: profile.streakReminders, last_seen_at: now })
    .where(eq(players.id, playerId));
}

/**
 * Store when the player was last seen, at most once per `minGapMs`, and the zone the request named, if any, when the
 * stored one may change to it (timeZoneChange).
 */
export async function saveLastSeen(db: D1Database, playerId: number, now: number, zone: string | null, minGapMs: number): Promise<void> {
  const orm = database(db);
  const seen = orm.update(players).set({ last_seen_at: now }).where(and(eq(players.id, playerId), lt(players.last_seen_at, now - minGapMs)));
  await orm.batch([seen, timeZoneChange(orm, playerId, zone, now)]);
}

/**
 * The statement that stores `zone` as the player's at `now`: only a zone, only when it differs, and at most once per
 * TIME_ZONE_CHANGE_GAP_MS (the rule playerZone reads by). Atomic, so two requests at once change it once.
 */
export function timeZoneChange(orm: Database, playerId: number, zone: string | null, now: number) {
  const canChange = or(isNull(players.time_zone_changed_at), lte(players.time_zone_changed_at, now - TIME_ZONE_CHANGE_GAP_MS));
  return orm
    .update(players)
    .set({ time_zone: zone, time_zone_changed_at: now })
    .where(and(eq(players.id, playerId), sql`${zone} IS NOT NULL`, sql`${players.time_zone} IS NOT ${zone}`, canChange));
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
