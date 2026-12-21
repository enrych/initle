import { HOUR_MS, randomString, sha256Hex, uuidv7 } from "@initle/core";
import { LAST_SOLVED, PLAYER_COLUMNS, type Player } from "./player";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const SHORT_CODE_LENGTH = 6;
const LONG_CODE_LENGTH = 7;
/** Codes grow to 7 characters once players reach 30% of the 32^6 six-character codes, so random picks rarely clash. */
const CODE_GROW_AT = 0.3 * CODE_ALPHABET.length ** SHORT_CODE_LENGTH;
const CODE_CHECK_MS = HOUR_MS;
/** Friend-code clashes retried before giving up. */
const MAX_CREATE_ATTEMPTS = 6;

export type NewPlayer = { name: string; avatar: string; showOnLeaderboard: number; streakReminders: number };
export type Profile = { name: string; avatar: string; showOnLeaderboard: number; streakReminders: number };

export async function findPlayer(db: D1Database, token: string): Promise<Player | null> {
  return db
    .prepare(`SELECT ${PLAYER_COLUMNS} FROM devices t JOIN players p ON p.id = t.player_id ${LAST_SOLVED} WHERE t.token_hash = ?`)
    .bind(await sha256Hex(token))
    .first<Player>();
}

export async function findPlayerByFriendCode(db: D1Database, code: string): Promise<Player | null> {
  return db.prepare(`SELECT ${PLAYER_COLUMNS} FROM players p ${LAST_SOLVED} WHERE p.friend_code = ?`).bind(code).first<Player>();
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
    const code = randomString(CODE_ALPHABET, length);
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
  // One transaction: a token already taken (a parallel request) leaves no player behind.
  const [player] = await db.batch<{ id: number }>([
    db
      .prepare(
        "INSERT INTO players (account_id, friend_code, name, avatar, show_on_leaderboard, streak_reminders, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .bind(accountId, code, fields.name, fields.avatar, fields.showOnLeaderboard, fields.streakReminders, now, now),
    db.prepare("INSERT INTO devices (token_hash, player_id, created_at) SELECT ?, id, ? FROM players WHERE account_id = ?").bind(hash, now, accountId),
  ]);
  return player!.results[0]!.id;
}

function newPlayerRow(id: number, accountId: string, code: string, fields: NewPlayer): Player {
  return {
    id,
    account_id: accountId,
    friend_code: code,
    name: fields.name,
    avatar: fields.avatar,
    show_on_leaderboard: fields.showOnLeaderboard,
    cur_streak: 0,
    best_streak: 0,
    last_solved_puzzle_id: null,
    last_solved_date: null,
    time_zone: null,
    streak_reminders: fields.streakReminders,
    signed_in: 0,
  };
}

let codeLength = { length: SHORT_CODE_LENGTH, checkedAt: 0 };

/**
 * MAX(id) instead of COUNT(*): one index lookup, not a scan of every player (D1 bills rows read). It counts players
 * made, deleted guests too, so it grows codes early rather than late. Checked at most once an hour per isolate, and
 * never again once codes are long.
 */
async function friendCodeLength(db: D1Database): Promise<number> {
  if (codeLength.length === LONG_CODE_LENGTH || Date.now() - codeLength.checkedAt < CODE_CHECK_MS) return codeLength.length;
  const row = await db.prepare("SELECT MAX(id) AS n FROM players").first<{ n: number | null }>();
  codeLength = { length: (row?.n ?? 0) >= CODE_GROW_AT ? LONG_CODE_LENGTH : SHORT_CODE_LENGTH, checkedAt: Date.now() };
  return codeLength.length;
}

export async function updateProfile(db: D1Database, playerId: number, profile: Profile, now: number): Promise<void> {
  await db
    .prepare("UPDATE players SET name = ?, avatar = ?, show_on_leaderboard = ?, streak_reminders = ?, last_seen_at = ? WHERE id = ?")
    .bind(profile.name, profile.avatar, profile.showOnLeaderboard, profile.streakReminders, now, playerId)
    .run();
}

/** Store the player's time zone. */
export async function saveTimeZone(db: D1Database, playerId: number, zone: string): Promise<void> {
  await db.prepare("UPDATE players SET time_zone = ? WHERE id = ?").bind(zone, playerId).run();
}

/**
 * Store when the player was last seen (and the zone the request named, if any), at most once per `minGapMs` unless
 * the zone changed.
 */
export async function saveLastSeen(db: D1Database, playerId: number, now: number, zone: string | null, minGapMs: number): Promise<void> {
  await db
    .prepare("UPDATE players SET last_seen_at = ?1, time_zone = COALESCE(?4, time_zone) WHERE id = ?2 AND (last_seen_at < ?3 OR time_zone IS NOT COALESCE(?4, time_zone))")
    .bind(now, playerId, now - minGapMs, zone)
    .run();
}

/**
 * Delete the player behind this token hash, for good: one statement, and the foreign keys (ON DELETE CASCADE) remove
 * its devices, sign-ins, friends (both ways), Daily results, Solo progress, push subscriptions and room invites.
 * Returns the deleted account id, or null when the token has no player.
 */
export async function deletePlayerByTokenHash(db: D1Database, hash: string): Promise<string | null> {
  const gone = await db
    .prepare("DELETE FROM players WHERE id = (SELECT player_id FROM devices WHERE token_hash = ?) RETURNING account_id")
    .bind(hash)
    .first<{ account_id: string }>();
  return gone?.account_id ?? null;
}
