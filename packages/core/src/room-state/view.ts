// What every client may see of a room's seats and invites, whatever game it plays.
import { INVITE_TTL_MS } from "../config";
import type { RoomBase, ViewInvite, ViewSeat } from "../types";

export type Standing = { id: string; score: number; rank: number };

export function buildViewSeats(room: RoomBase): ViewSeat[] {
  return room.order.map((id) => {
    const seat = room.players[id]!;
    return { id, name: seat.name, avatar: seat.avatar, friendId: seat.friendId, score: seat.score, connected: seat.connected, host: room.hostId === id };
  });
}

/**
 * Invites for the lobby; a friend who holds a seat is in the player list instead. Whether a friend got a push says whether they have notifications on: only the one who invited them sees it.
 */
export function buildViewInvites(room: RoomBase, me: string | null, now: number): ViewInvite[] {
  const seated = new Set(room.order.map((id) => room.players[id]!.accountId).filter(Boolean));
  const myAccount = me === null ? null : room.players[me]?.accountId;
  return room.invites
    .filter((invite) => !seated.has(invite.accountId))
    .map((invite) => ({
      id: invite.id,
      friendId: invite.friendId,
      name: invite.name,
      avatar: invite.avatar,
      status: invite.status === "open" && now - invite.at > INVITE_TTL_MS ? "expired" : invite.status,
      expiresAt: invite.at + INVITE_TTL_MS,
      ...(myAccount && myAccount === invite.inviterAccountId ? { notified: invite.notified } : {}),
    }));
}

/** The room's seats by score, best first: equal scores share a rank and keep their seat order. */
export function rankSeatsByScore(room: RoomBase): Standing[] {
  const bestFirst = room.order.map((id) => ({ id, score: room.players[id]!.score })).sort((a, b) => b.score - a.score);
  return bestFirst.map(({ id, score }) => ({ id, score, rank: bestFirst.findIndex((other) => other.score === score) + 1 }));
}
