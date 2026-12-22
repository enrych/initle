// Friends: stored both ways, so each side's list and board read one index range.
import { QueryBuilder, and, eq, friends, or, players, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import { HttpError } from "../platform/errors";
import type { Player } from "./player";

const MAX_FRIENDS = 200;

export type Friend = { id: string; name: string; avatar: string };

/** Add the player with this friend code as my friend (both ways, idempotent). Throws a 400 for my own or an unknown code, or over the cap. */
export async function addFriend(db: D1Database, me: Player, code: string): Promise<{ ok: true; friend: Friend }> {
  if (code === me.friend_code) throw new HttpError(400, "That's your own code.");
  const friend = await database(db)
    .select({ id: players.id, friend_code: players.friend_code, name: players.name, avatar: players.avatar })
    .from(players)
    .where(eq(players.friend_code, code))
    .get();
  if (!friend) throw new HttpError(400, "No player with that code.");
  if ((await countFriends(db, me.id)) >= MAX_FRIENDS) throw new HttpError(400, `You can have up to ${MAX_FRIENDS} friends.`);
  await saveFriendship(db, me.id, friend.id, Date.now());
  return { ok: true, friend: { id: friend.friend_code, name: friend.name, avatar: friend.avatar } };
}

async function countFriends(db: D1Database, playerId: number): Promise<number> {
  const row = await database(db).select({ n: sql<number>`COUNT(*)` }).from(friends).where(eq(friends.player_id, playerId)).get();
  return row?.n ?? 0;
}

async function saveFriendship(db: D1Database, playerId: number, friendId: number, now: number): Promise<void> {
  const orm = database(db);
  const insert = (from: number, to: number) => orm.insert(friends).values({ player_id: from, friend_id: to, created_at: now }).onConflictDoNothing();
  await orm.batch([insert(playerId, friendId), insert(friendId, playerId)]);
}

/** Remove the friend with this code, both ways. Harmless when they aren't one. */
export async function removeFriend(db: D1Database, me: Player, code: string): Promise<void> {
  const friendByCode = new QueryBuilder().select({ id: players.id }).from(players).where(eq(players.friend_code, code));
  await database(db)
    .delete(friends)
    .where(or(and(eq(friends.player_id, me.id), eq(friends.friend_id, friendByCode)), and(eq(friends.friend_id, me.id), eq(friends.player_id, friendByCode))));
}
