// Who sits in a room: opening it, taking, leaving and losing a seat, and who hosts.
import { CONFIG } from "../config";
import { checkName } from "../moderation";
import { type RoomActionHandler, type RoomActionOf, changed, notHost, unchanged } from "./action-handler";
import { addInvites } from "./invites";
import { pauseGame } from "./pause";
import type { ErrorCode, RoomBase, Seat } from "./types";

type Create = RoomActionOf<"create">;
type Join = RoomActionOf<"join">;

/** The seat the player now holds, or why the room turned them away. */
type JoinResult = { ok: true; seat: Seat } | { ok: false; code: ErrorCode; message: string };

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
 * over; the Room closes the older socket), else by seat id with its rejoin token.
 */
export function seatJoiner(room: RoomBase, join: Join, now: number): JoinResult {
  if (!room.created) return { ok: false, code: "ROOM_NOT_FOUND", message: "That room doesn't exist." };
  const accountId = join.account?.accountId ?? null;
  if (isBanned(room, join.token, accountId)) return { ok: false, code: "BANNED", message: "The host removed you from this room." };
  const name = checkName(join.name);
  if (!name.ok) return { ok: false, code: "BAD_NAME", message: name.message };
  const accountSeat = accountId ? findSeatByAccount(room, accountId) : undefined;
  const existing = accountSeat ?? room.players[join.playerId];
  if (existing && !accountSeat && existing.token !== join.token) return { ok: false, code: "UNKNOWN_PLAYER", message: "Session mismatch. Reload to rejoin." };
  if (!existing && room.order.length >= CONFIG.MAX_PLAYERS) return { ok: false, code: "ROOM_FULL", message: "This room is full." };

  const seat = existing ?? newSeat(join, name.text, now);
  if (existing) retakeSeat(existing, join, name.text);
  else addSeat(room, seat);
  updateOwnerAndHost(room, seat.id, accountId);
  return { ok: true, seat };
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
  seat.photoUrl = join.photoUrl;
}

function newSeat(join: Join, name: string, now: number): Seat {
  return {
    id: join.playerId,
    token: join.token,
    name,
    photoUrl: join.photoUrl,
    accountId: join.account?.accountId ?? null,
    friendId: join.account?.friendId ?? null,
    score: 0,
    connected: true,
    joinedAt: now,
  };
}

function addSeat(room: RoomBase, seat: Seat): void {
  room.players[seat.id] = seat;
  room.order.push(seat.id);
  // A room created for an account waits for that account's seat to own it.
  if (!room.ownerAccountId) room.ownerId ??= seat.id;
}

/** The owner's seat owns the room; in the lobby, the owner is host whenever they're here. */
function updateOwnerAndHost(room: RoomBase, seatId: string, accountId: string | null): void {
  if (accountId && accountId === room.ownerAccountId) room.ownerId = seatId;
  if (room.phase === "lobby" && seatId === room.ownerId) room.hostId = seatId;
  ensureHost(room);
}

/** The seat stays for a rejoin, but an away player never hosts while someone else is here. */
function disconnectSeat(room: RoomBase, seat: Seat): void {
  seat.connected = false;
  ensureHost(room);
}

/** Nobody is connected while a phase timer runs. */
const hasEveryoneLeftMidTimer = (room: RoomBase): boolean => connectedIds(room).length === 0 && room.deadline !== null && !room.paused;

/** The host removes a seat for good: neither its token nor its account can rejoin. */
export function banSeat(room: RoomBase, seat: Seat): void {
  room.banned.push(seat.token);
  if (seat.accountId) room.bannedAccounts.push(seat.accountId);
  removeSeat(room, seat.id);
}

/** A new game keeps only the seats still connected, each with its score back at zero. */
export function resetSeatsForNewGame(room: RoomBase): void {
  for (const id of [...room.order]) {
    const seat = room.players[id]!;
    if (seat.connected) seat.score = 0;
    else removeSeat(room, id);
  }
}

function removeSeat(room: RoomBase, seatId: string): void {
  delete room.players[seatId];
  room.order = room.order.filter((id) => id !== seatId);
  if (room.hostId === seatId) room.hostId = null;
}

/** Keep a connected host: the current one if still here, else the first connected seat; nobody when the room is empty. */
export function ensureHost(room: RoomBase): void {
  if (room.hostId && room.players[room.hostId]?.connected) return;
  const next = connectedIds(room)[0];
  if (next) room.hostId = next;
  else if (!room.hostId || !room.players[room.hostId]) room.hostId = null;
}

/** A game needs MIN_PLAYERS players who are here. */
export const hasEnoughPlayers = (room: RoomBase): boolean => connectedIds(room).length >= CONFIG.MIN_PLAYERS;

export const isHost = (room: RoomBase, playerId: string): boolean => room.hostId === playerId;

export function connectedIds(room: RoomBase): string[] {
  return room.order.filter((id) => room.players[id]?.connected);
}

export function findSeatByAccount(room: RoomBase, accountId: string): Seat | undefined {
  return room.order.map((id) => room.players[id]!).find((seat) => seat.accountId === accountId);
}

export function findSeatByToken(room: RoomBase, token: string): Seat | undefined {
  return room.order.map((id) => room.players[id]!).find((seat) => seat.token === token);
}
