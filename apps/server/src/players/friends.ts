// Friends: stored both ways, so each side's list and board read one index range.
import { QueryBuilder, alias, and, eq, friends, lte, ne, notExists, or, players, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import { HttpError } from "../platform/errors";
import type { Player } from "./player";

export const MAX_FRIENDS = 200;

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

/**
 * The statements that give `intoId` the friends of `fromId` (both ways, each friendship keeping its date): not
 * `intoId` itself nor its friends already, and only while it has room under MAX_FRIENDS, oldest first. `fromId`'s own
 * rows stay, for deleting it to remove. The friends' side runs first: it leaves `intoId`'s rows, which pick the
 * friends, unchanged, so both statements pick the same ones.
 */
export function moveFriends(orm: Database, fromId: number, intoId: number) {
  const query = new QueryBuilder();
  const carried = carriedFriends(query, fromId, intoId);
  return [
    orm.insert(friends).select(query.select({ player_id: carried.friend_id, friend_id: sql<number>`${intoId}`.as("friend_id"), created_at: carried.created_at }).from(carried)),
    orm.insert(friends).select(query.select({ player_id: sql<number>`${intoId}`.as("player_id"), friend_id: carried.friend_id, created_at: carried.created_at }).from(carried)),
  ] as const;
}

/** How many friends `intoId` would gain from `fromId` (moveFriends). */
export function carriedFriendCount(orm: Database, fromId: number, intoId: number) {
  const query = new QueryBuilder();
  return orm.select({ n: sql<number>`COUNT(*)` }).from(carriedFriends(query, fromId, intoId));
}

/** `fromId`'s friends that `intoId` gains: new to it, oldest first, as many as it has room for. */
function carriedFriends(query: QueryBuilder, fromId: number, intoId: number) {
  const mine = alias(friends, "mine");
  const alreadyMine = query.select({ one: sql`1` }).from(mine).where(and(eq(mine.player_id, intoId), eq(mine.friend_id, friends.friend_id)));
  const room = query.select({ n: sql<number>`${MAX_FRIENDS} - COUNT(*)` }).from(mine).where(eq(mine.player_id, intoId));
  const candidates = query
    .select({
      friend_id: friends.friend_id,
      created_at: friends.created_at,
      rank: sql<number>`ROW_NUMBER() OVER (ORDER BY ${friends.created_at}, ${friends.friend_id})`.as("rank"),
    })
    .from(friends)
    .where(and(eq(friends.player_id, fromId), ne(friends.friend_id, intoId), notExists(alreadyMine)))
    .as("candidates");
  return query.select({ friend_id: candidates.friend_id, created_at: candidates.created_at }).from(candidates).where(lte(candidates.rank, room)).as("carried");
}
