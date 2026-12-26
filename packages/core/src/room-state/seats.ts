import { CONFIG } from "../config";
import type { Player, Room, RoomBase, Seat } from "../types";

export function connectedIds(room: RoomBase): string[] {
  return room.order.filter((id) => room.players[id]?.connected);
}

export const isHost = (room: RoomBase, playerId: string): boolean => room.hostId === playerId;

/** Keep a connected host: the current one if still here, else the first connected seat; nobody when the room is empty. */
export function ensureHost(room: RoomBase): void {
  if (room.hostId && room.players[room.hostId]?.connected) return;
  const next = connectedIds(room)[0];
  if (next) room.hostId = next;
  else if (!room.hostId || !room.players[room.hostId]) room.hostId = null;
}

export function removePlayer(room: RoomBase, playerId: string): void {
  delete room.players[playerId];
  room.order = room.order.filter((id) => id !== playerId);
  if (room.hostId === playerId) room.hostId = null;
}

export function findSeatByAccount<S extends Seat>(room: RoomBase<S>, accountId: string): S | undefined {
  return room.order.map((id) => room.players[id]!).find((player) => player.accountId === accountId);
}

export function findSeatByToken<S extends Seat>(room: RoomBase<S>, token: string): S | undefined {
  return room.order.map((id) => room.players[id]!).find((player) => player.token === token);
}

export const emptyStats = (): Player["stats"] => ({ solves: 0, firstSolves: 0, fooled: 0, foundReal: 0, fastest: null });

/** A new game keeps only the seats still connected, each with its score back at zero. */
export function resetSeatsForNewGame(room: RoomBase): void {
  for (const id of [...room.order]) {
    const seat = room.players[id]!;
    if (seat.connected) seat.score = 0;
    else removePlayer(room, id);
  }
}

/** A new Classic or Race game also starts every seat's award counters at zero. */
export function resetPlayersForNewGame(room: Room): void {
  resetSeatsForNewGame(room);
  for (const id of room.order) room.players[id]!.stats = emptyStats();
}

/**
 * Count one guess (or fake) against the player's limit of GUESS_LIMIT per GUESS_WINDOW_MS. False when the limit is
 * reached: the guess must be refused.
 */
export function takeGuessSlot(player: Player, now: number): boolean {
  player.guessTimes = player.guessTimes.filter((at) => now - at < CONFIG.GUESS_WINDOW_MS);
  if (player.guessTimes.length >= CONFIG.GUESS_LIMIT) return false;
  player.guessTimes.push(now);
  return true;
}

/** The message for a refused guess; `tries` names what was sent ("guesses", "tries"). */
export const rateLimitMessage = (tries: string): string =>
  `Slow down: ${CONFIG.GUESS_LIMIT} ${tries} per ${CONFIG.GUESS_WINDOW_MS / 1000} seconds.`;
