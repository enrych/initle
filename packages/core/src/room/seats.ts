import { CONFIG } from "../config";
import { endPhaseIfAllActed } from "../classic/rounds";
import { type ActionHandler, changed, notHost, rejected, unchanged } from "../room-state/action-handler";
import { finishGame, initialRoom } from "../room-state/room";
import { emptyStats, ensureHost, isHost, resetPlayersForNewGame } from "../room-state/seats";
import type { Player, Room, Seat } from "../types";
import { pauseGame } from "./pause";
import { resumeGame } from "./resume";
import { banSeat, disconnectSeat, hasEveryoneLeftMidTimer, openRoom, seatJoiner } from "./seating";

export const createRoom: ActionHandler<"create"> = ({ prev, room, action, now }) => {
  if (room.created) return unchanged(prev);
  return changed(openRoom(initialRoom(action.code), action, now));
};

/** A player takes a seat, or takes back their own; an auto-paused game goes on. */
export const joinRoom: ActionHandler<"join"> = ({ prev, room, action, now, clock }) => {
  const refusal = seatJoiner(room, action, now, newPlayer);
  if (refusal) return rejected(prev, action.playerId, refusal.code, refusal.message);
  if (room.paused?.auto) resumeGame(room, now, clock);
  return changed(room);
};

const newPlayer = (seat: Seat): Player => ({ ...seat, guessTimes: [], lastReact: null, stats: emptyStats() });

/**
 * A player's connection closed: the seat stays, for a rejoin. Everyone gone (closed laptops, dinner) freezes the game
 * instead of letting timers run out; not in a race, which runs on one shared clock that reconnecting players rejoin.
 */
export const leaveRoom: ActionHandler<"leave"> = ({ prev, room, action, now, clock }) => {
  const player = room.players[action.playerId];
  if (!player) return unchanged(prev);
  disconnectSeat(room, player);
  if (hasEveryoneLeftMidTimer(room) && !room.race) pauseGame(room, now, true);
  else endPhaseIfAllActed(room, now, clock);
  return changed(room);
};

/** The host removes a player, who can't rejoin with that token or account; their round entries go with them. */
export const kickPlayer: ActionHandler<"kick"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "remove players");
  const kicked = room.players[action.target];
  if (action.target === action.playerId || !kicked) return unchanged(prev);
  banSeat(room, kicked);
  forgetRoundEntries(room, action.target);
  ensureHost(room);
  endPhaseIfAllActed(room, now, clock);
  return changed(room, [{ type: "kicked", playerId: action.target }]);
};

function forgetRoundEntries(room: Room, playerId: string): void {
  if (room.round) {
    delete room.round.fakes[playerId];
    delete room.round.votes[playerId];
    delete room.round.solves[playerId];
    delete room.round.locked[playerId];
  }
  if (room.race) delete room.race.runs[playerId];
}

/** A reaction everyone sees, at most one per REACT_MIN_MS per player. */
export const react: ActionHandler<"react"> = ({ prev, room, action, now }) => {
  const player = room.players[action.playerId];
  if (!player || (player.lastReact !== null && now - player.lastReact < CONFIG.REACT_MIN_MS)) return unchanged(prev);
  player.lastReact = now;
  return changed(room, [{ type: "reaction", playerId: action.playerId, emoji: action.emoji }]);
};

/** The host ends the game now: straight to the podium. */
export const endByHost: ActionHandler<"end"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "end the game");
  if (room.phase === "lobby" || room.phase === "final") return unchanged(prev);
  room.paused = null;
  finishGame(room);
  return changed(room);
};

/** After the game, the host takes everyone still here back to the lobby. */
export const playAgain: ActionHandler<"again"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "restart");
  if (room.phase !== "final") return rejected(prev, action.playerId, "BAD_PHASE", "The game isn't over yet.");
  resetPlayersForNewGame(room);
  room.phase = "lobby";
  room.round = null;
  room.plan = [];
  room.pool = [];
  room.deadline = null;
  room.paused = null;
  room.race = null;
  room.prevScores = {};
  ensureHost(room);
  return changed(room);
};
