import { CONFIG, INVITE_TTL_MS } from "../config";
import { type RoomActionHandler, changed, notSeated, rejected, unchanged } from "../room-state/action-handler";
import { findSeatByAccount, findSeatByToken } from "../room-state/seats";
import type { InviteTarget, RoomBase, RoomInvite, Seat, SeatAccount } from "../types";

/**
 * Server-only (Worker RPC): the seat holding `inviterToken` invites friends. Refused as full only when none could be
 * added and the room has no place left.
 */
export const inviteFriends: RoomActionHandler<"invite"> = ({ prev, room, action, now }) => {
  const inviter = findSeatByToken(room, action.inviterToken);
  if (!inviter) return notSeated(prev, null);
  if (action.inviter) adoptVerifiedAccount(room, inviter, action.inviter);
  const added = addInvites(room, inviter.accountId, action.list, now);
  if (added === 0 && isRoomFull(room, now)) return rejected(prev, inviter.id, "ROOM_FULL", "This room is full.");
  return changed(room);
};

export const answerInvite: RoomActionHandler<"invite-status"> = ({ prev, room, action }) => {
  const invite = room.invites.find((i) => i.id === action.inviteId);
  if (!invite) return unchanged(prev);
  invite.status = action.status;
  return changed(room);
};

/**
 * A seat taken before its profile existed has no account; the account the Worker verified for its token lets "X is
 * in" reach the inviter. Never one another seat already holds.
 */
function adoptVerifiedAccount(room: RoomBase, inviter: Seat, verified: SeatAccount): void {
  if (inviter.accountId === verified.accountId || findSeatByAccount(room, verified.accountId)) return;
  inviter.accountId = verified.accountId;
  inviter.friendId = verified.friendId;
}

/**
 * Record invites, skipping friends already seated or holding an open invite. Seats plus open invites never pass
 * MAX_PLAYERS. Returns how many were added.
 */
export function addInvites(room: RoomBase, inviterAccountId: string | null, targets: InviteTarget[], now: number): number {
  let added = 0;
  for (const target of targets) {
    if (isRoomFull(room, now)) break;
    if (findSeatByAccount(room, target.accountId) || hasOpenInvite(room, target.accountId, now)) continue;
    // A re-invite replaces the friend's expired or answered one.
    room.invites = room.invites.filter((i) => i.accountId !== target.accountId);
    room.invites.push(newInvite(target, inviterAccountId, now));
    added++;
  }
  return added;
}

/** Seats and open invites together fill the room. */
function isRoomFull(room: RoomBase, now: number): boolean {
  return room.order.length + room.invites.filter((i) => isInviteOpen(i, now)).length >= CONFIG.MAX_PLAYERS;
}

const hasOpenInvite = (room: RoomBase, accountId: string, now: number): boolean =>
  room.invites.some((i) => i.accountId === accountId && isInviteOpen(i, now));

/** An invite holds a place while unanswered and younger than INVITE_TTL_MS. */
const isInviteOpen = (invite: RoomInvite, now: number): boolean => invite.status === "open" && now - invite.at <= INVITE_TTL_MS;

function newInvite(target: InviteTarget, inviterAccountId: string | null, now: number): RoomInvite {
  return {
    id: target.id,
    accountId: target.accountId,
    friendId: target.friendId,
    name: target.name,
    avatar: target.avatar,
    at: now,
    status: "open",
    inviterAccountId,
    notified: target.notified === true,
  };
}
