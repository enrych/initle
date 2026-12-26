import { changed, notHost, rejected, unchanged } from "../room-state/action-handler";
import { LOBBY_PHASE } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import { resumeTimer } from "../room/pause";
import { banSeat, seatJoiner } from "../room/seating";
import type { OpenRound, RevealedRound, RoundsHandler, RoundsRoomIn } from "./room";

/**
 * A player takes a seat in the lobby, or takes back their own at any time. A game is played by the seats it started
 * with, so a newcomer is turned away until the room is back in the lobby. `room` is a copy: a join turned away after
 * seating returns `prev`.
 */
export const joinRoom: RoundsHandler<"join"> = ({ prev, room, action, now }) => {
  const join = seatJoiner(room, action, now, (seat) => seat);
  if (!join.ok) return rejected(prev, action.playerId, join.code, join.message);
  const isNewcomer = !prev.players[join.seat.id];
  if (isNewcomer && room.phase !== LOBBY_PHASE) return rejected(prev, action.playerId, "GAME_IN_PROGRESS", "Game in progress. You'll be in the next one.");
  if (room.paused?.auto) resumeTimer(room, now);
  if (room.phase === "round") comeIntoRound(room, join.seat.id, now);
  return changed(room);
};

/** The host removes a player, who can't rejoin with that token or account; their round entries go with them. */
export const kickPlayer: RoundsHandler<"kick"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "remove players");
  const kicked = room.players[action.target];
  if (action.target === action.playerId || !kicked) return unchanged(prev);
  banSeat(room, kicked);
  if (room.phase === "round") forgetPlayer(room.round, kicked.id);
  if (room.phase === "reveal") forgetFinder(room.round, kicked.id);
  return changed(room, [{ type: "kicked", playerId: kicked.id }]);
};

/** A round's players are the game's players who are here at some point while it runs: a paused round still runs. */
function comeIntoRound(room: RoundsRoomIn<"round">, playerId: string, now: number): void {
  const isRunning = room.deadline === null || now < room.deadline;
  if (isRunning && !room.round.playerIds.includes(playerId)) room.round.playerIds.push(playerId);
}

/** The round is scored as if the player never played it. */
function forgetPlayer(round: OpenRound, playerId: string): void {
  round.playerIds = round.playerIds.filter((id) => id !== playerId);
  delete round.finds[playerId];
  delete round.notCounted[playerId];
}

/** The player leaves the names' finders, and a name nobody else found goes too. The points the others scored stand. */
function forgetFinder(round: RevealedRound, playerId: string): void {
  round.playerIds = round.playerIds.filter((id) => id !== playerId);
  delete round.notCounted[playerId];
  const names = round.names.map((name) => ({ ...name, finderIds: name.finderIds.filter((id) => id !== playerId) }));
  round.names = names.filter((name) => name.finderIds.length > 0);
}
