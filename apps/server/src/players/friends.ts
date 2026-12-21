// Friends: stored both ways, so each side's list and board read one index range.
import { HttpError } from "../platform/errors";
import type { Player } from "./player";

const MAX_FRIENDS = 200;

export type Friend = { id: string; name: string; avatar: string };

/** Add the player with this friend code as my friend (both ways, idempotent). Throws a 400 for my own or an unknown code, or over the cap. */
export async function addFriend(db: D1Database, me: Player, code: string): Promise<{ ok: true; friend: Friend }> {
  if (code === me.friend_code) throw new HttpError(400, "That's your own code.");
  const friend = await db.prepare("SELECT id, friend_code, name, avatar FROM players WHERE friend_code = ?").bind(code).first<{ id: number; friend_code: string; name: string; avatar: string }>();
  if (!friend) throw new HttpError(400, "No player with that code.");
  if ((await countFriends(db, me.id)) >= MAX_FRIENDS) throw new HttpError(400, `You can have up to ${MAX_FRIENDS} friends.`);
  await saveFriendship(db, me.id, friend.id, Date.now());
  return { ok: true, friend: { id: friend.friend_code, name: friend.name, avatar: friend.avatar } };
}

async function countFriends(db: D1Database, playerId: number): Promise<number> {
  return (await db.prepare("SELECT COUNT(*) AS n FROM friends WHERE player_id = ?").bind(playerId).first<{ n: number }>())?.n ?? 0;
}

async function saveFriendship(db: D1Database, playerId: number, friendId: number, now: number): Promise<void> {
  const insert = "INSERT OR IGNORE INTO friends (player_id, friend_id, created_at) VALUES (?, ?, ?)";
  await db.batch([db.prepare(insert).bind(playerId, friendId, now), db.prepare(insert).bind(friendId, playerId, now)]);
}

/** Remove the friend with this code, both ways. Harmless when they aren't one. */
export async function removeFriend(db: D1Database, me: Player, code: string): Promise<void> {
  await db
    .prepare(
      `DELETE FROM friends WHERE (player_id = ?1 AND friend_id = (SELECT id FROM players WHERE friend_code = ?2))
                              OR (friend_id = ?1 AND player_id = (SELECT id FROM players WHERE friend_code = ?2))`,
    )
    .bind(me.id, code)
    .run();
}
