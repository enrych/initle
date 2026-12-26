// Who sits in a room, whatever game it plays: opening it, taking, leaving and losing a seat, and who hosts.
import { CONFIG } from "../config";
import { checkName } from "../moderation";
import { type RoomActionHandler, type RoomActionOf, changed, notHost, rejected, unchanged } from "../room-state/action-handler";
import { LOBBY_PHASE } from "../room-state/phases";
import { connectedIds, ensureHost, findSeatByAccount, isHost, removePlayer } from "../room-state/seats";
import type { ErrorCode, RoomBase, Seat } from "../types";
import { addInvites } from "./invites";
import { pauseGame, resumeTimer } from "./pause";

type Create = RoomActionOf<"create">;
type Join = RoomActionOf<"join">;

export type JoinRefusal = { code: ErrorCode; message: string };

/**
 * A player takes a seat in a room whose game keeps nothing more on a seat, or takes back their own; an auto-paused
 * game goes on.
 */
export const takeSeat: RoomActionHandler<"join"> = ({ prev, room, action, now }) => {
  const refusal = seatJoiner(room, action, now, (seat) => seat);
  if (refusal) return rejected(prev, action.playerId, refusal.code, refusal.message);
  if (room.paused?.auto) resumeTimer(room, now);
  return changed(room);
};

/**
 * A player's connection closed: the seat stays, for a rejoin. Everyone gone (closed laptops, dinner) freezes the game
 * instead of letting timers run out.
 */
export const leaveSeat: RoomActionHandler<"leave"> = ({ prev, room, action, now }) => {
  const seat = room.players[action.playerId];
  if (!seat) return unchanged(prev);
  disconnectSeat(room, seat);
  if (hasEveryoneLeftMidTimer(room)) pauseGame(room, now, true);
  return changed(room);
};

/** The host hands hosting, and ownership of the room, to another connected player. */
export const handOverHost: RoomActionHandler<"host"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "hand over hosting");
  const target = room.players[action.target];
  if (!target || !target.connected || target.id === action.playerId) return unchanged(prev);
  room.hostId = target.id;
  room.ownerId = target.id;
  room.ownerAccountId = target.accountId ?? null;
  return changed(room);
};

/**
 * The game's empty room comes into being. With "Start room", friends are invited before the creator has a seat, so
 * nobody needs a seat to open it.
 */
export function openRoom<R extends RoomBase>(fresh: R, create: Create, now: number): R {
  fresh.created = true;
  fresh.ownerAccountId = create.ownerAccountId ?? null;
  if (create.invites) addInvites(fresh, fresh.ownerAccountId, create.invites, now);
  return fresh;
}

/**
 * A player takes a seat, or takes back their own: by account (one seat per account, so a second device takes it
 * over; the Room closes the older socket), else by seat id with its rejoin token. `newPlayer` adds what the game
 * keeps on a new seat. Returns why the room turns the player away; null once they are seated.
 */
export function seatJoiner<S extends Seat>(room: RoomBase<S>, join: Join, now: number, newPlayer: (seat: Seat) => S): JoinRefusal | null {
  if (!room.created) return { code: "ROOM_NOT_FOUND", message: "That room doesn't exist." };
  const accountId = join.account?.accountId ?? null;
  if (isBanned(room, join.token, accountId)) return { code: "BANNED", message: "The host removed you from this room." };
  const name = checkName(join.name);
  if (!name.ok) return { code: "BAD_NAME", message: name.message };
  const accountSeat = accountId ? findSeatByAccount(room, accountId) : undefined;
  const existing = accountSeat ?? room.players[join.playerId];
  if (existing && !accountSeat && existing.token !== join.token) return { code: "UNKNOWN_PLAYER", message: "Session mismatch. Reload to rejoin." };
  if (!existing && room.order.length >= CONFIG.MAX_PLAYERS) return { code: "ROOM_FULL", message: "This room is full." };

  if (existing) retakeSeat(existing, join, name.text);
  else addSeat(room, newPlayer(newSeat(join, name.text, now)));
  updateOwnerAndHost(room, existing?.id ?? join.playerId, accountId);
  return null;
}

const isBanned = (room: RoomBase, token: string, accountId: string | null): boolean =>
  room.banned.includes(token) || (!!accountId && room.bannedAccounts.includes(accountId));

function retakeSeat(seat: Seat, join: Join, name: string): void {
  seat.token = join.token;
  if (join.account?.accountId) {
    seat.accountId = join.account.accountId;
    seat.friendId = join.account.friendId;
  }
  seat.connected = true;
  seat.name = name;
  seat.avatar = join.avatar;
}

function newSeat(join: Join, name: string, now: number): Seat {
  return {
    id: join.playerId,
    token: join.token,
    name,
    avatar: join.avatar,
    accountId: join.account?.accountId ?? null,
    friendId: join.account?.friendId ?? null,
    score: 0,
    connected: true,
    joinedAt: now,
  };
}

function addSeat<S extends Seat>(room: RoomBase<S>, seat: S): void {
  room.players[seat.id] = seat;
  room.order.push(seat.id);
  // A room created for an account waits for that account's seat to own it.
  if (!room.ownerAccountId) room.ownerId ??= seat.id;
}

/** The owner's seat owns the room; in the lobby, the owner is host whenever they're here. */
function updateOwnerAndHost(room: RoomBase, seatId: string, accountId: string | null): void {
  if (accountId && accountId === room.ownerAccountId) room.ownerId = seatId;
  if (room.phase === LOBBY_PHASE && seatId === room.ownerId) room.hostId = seatId;
  ensureHost(room);
}

/** The seat stays for a rejoin, but an away player never hosts while someone else is here. */
export function disconnectSeat(room: RoomBase, seat: Seat): void {
  seat.connected = false;
  ensureHost(room);
}

/** Nobody is connected while a phase timer runs. */
export const hasEveryoneLeftMidTimer = (room: RoomBase): boolean => connectedIds(room).length === 0 && room.deadline !== null && !room.paused;

/** The host removes a seat for good: neither its token nor its account can rejoin. */
export function banSeat(room: RoomBase, seat: Seat): void {
  room.banned.push(seat.token);
  if (seat.accountId) room.bannedAccounts.push(seat.accountId);
  removePlayer(room, seat.id);
}

/** A game needs MIN_PLAYERS players who are here. */
export const hasEnoughPlayers = (room: RoomBase): boolean => connectedIds(room).length >= CONFIG.MIN_PLAYERS;
