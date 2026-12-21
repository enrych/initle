import { CONFIG } from "../config";
import { endPhaseIfAllActed } from "../classic/rounds";
import { checkName } from "../moderation";
import { type ActionHandler, type ActionOf, changed, notHost, rejected, unchanged } from "../room-state/action-handler";
import { finishGame } from "../room-state/finish";
import { initialRoom } from "../room-state/initial-room";
import { connectedIds, emptyStats, ensureHost, findSeatByAccount, isHost, removePlayer, resetPlayersForNewGame } from "../room-state/seats";
import type { Player, Room } from "../types";
import { addInvites } from "./invites";
import { pauseGame, resumeGame } from "./pause";

type Join = ActionOf<"join">;

/**
 * The room comes into being. With "Start room", friends are invited before the creator has a seat, so there is no
 * seat check here.
 */
export const createRoom: ActionHandler<"create"> = ({ prev, room, action, now }) => {
  if (room.created) return unchanged(prev);
  const fresh = initialRoom(action.code);
  fresh.created = true;
  fresh.ownerAccountId = action.ownerAccountId ?? null;
  if (action.invites) addInvites(fresh, fresh.ownerAccountId ?? "", action.invites, now);
  return changed(fresh);
};

/**
 * A player takes a seat, or takes back their own: by account (one seat per account, so a second device takes it
 * over; the Room closes the older socket), else by seat id with its rejoin token.
 */
export const joinRoom: ActionHandler<"join"> = ({ prev, room, action, now, clock }) => {
  if (!room.created) return rejected(prev, action.playerId, "ROOM_NOT_FOUND", "That room doesn't exist.");
  const accountId = action.account?.accountId ?? null;
  if (isBanned(room, action.token, accountId)) return rejected(prev, action.playerId, "BANNED", "The host removed you from this room.");
  const name = checkName(action.name);
  if (!name.ok) return rejected(prev, action.playerId, "BAD_NAME", name.message);
  const accountSeat = accountId ? findSeatByAccount(room, accountId) : undefined;
  const existing = accountSeat ?? room.players[action.playerId];
  if (existing && !accountSeat && existing.token !== action.token)
    return rejected(prev, action.playerId, "UNKNOWN_PLAYER", "Session mismatch. Reload to rejoin.");
  if (!existing && room.order.length >= CONFIG.MAX_PLAYERS) return rejected(prev, action.playerId, "ROOM_FULL", "This room is full.");

  if (existing) retakeSeat(existing, action, name.text);
  else takeNewSeat(room, action, name.text, now);
  updateOwnerAndHost(room, existing?.id ?? action.playerId, accountId);
  if (room.paused?.auto) resumeGame(room, now, clock);
  return changed(room);
};

const isBanned = (room: Room, token: string, accountId: string | null): boolean =>
  room.banned.includes(token) || (!!accountId && room.bannedAccounts.includes(accountId));

function retakeSeat(seat: Player, action: Join, name: string): void {
  seat.token = action.token;
  if (action.account?.accountId) {
    seat.accountId = action.account.accountId;
    seat.friendId = action.account.friendId;
  }
  seat.connected = true;
  seat.name = name;
  seat.avatar = action.avatar;
}

function takeNewSeat(room: Room, action: Join, name: string, now: number): void {
  room.players[action.playerId] = {
    id: action.playerId,
    token: action.token,
    name,
    avatar: action.avatar,
    accountId: action.account?.accountId ?? null,
    friendId: action.account?.friendId ?? null,
    score: 0,
    connected: true,
    joinedAt: now,
    guessTimes: [],
    lastReact: 0,
    stats: emptyStats(),
  };
  room.order.push(action.playerId);
  // A room created for an account waits for that account's seat to own it.
  if (!room.ownerAccountId) room.ownerId ??= action.playerId;
}

/** The owner's seat owns the room; in the lobby, the owner is host whenever they're here. */
function updateOwnerAndHost(room: Room, seatId: string, accountId: string | null): void {
  if (accountId && accountId === room.ownerAccountId) room.ownerId = seatId;
  if (room.phase === "lobby" && seatId === room.ownerId) room.hostId = seatId;
  ensureHost(room);
}

/**
 * A player's connection closed: the seat stays, for a rejoin. Everyone gone (closed laptops, dinner) freezes the game
 * instead of letting timers run out; not in a race, which runs on one shared clock that reconnecting players rejoin.
 */
export const leaveRoom: ActionHandler<"leave"> = ({ prev, room, action, now, clock }) => {
  const player = room.players[action.playerId];
  if (!player) return unchanged(prev);
  player.connected = false;
  ensureHost(room);
  if (connectedIds(room).length === 0 && room.deadline !== null && !room.paused && !room.race) pauseGame(room, now, true);
  else endPhaseIfAllActed(room, now, clock);
  return changed(room);
};

/** The host hands hosting, and ownership of the room, to another connected player. */
export const handOverHost: ActionHandler<"host"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "hand over hosting");
  const target = room.players[action.target];
  if (!target || !target.connected || target.id === action.playerId) return unchanged(prev);
  room.hostId = target.id;
  room.ownerId = target.id;
  room.ownerAccountId = target.accountId ?? null;
  return changed(room);
};

/** The host removes a player, who can't rejoin with that token or account; their round entries go with them. */
export const kickPlayer: ActionHandler<"kick"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "remove players");
  const kicked = room.players[action.target];
  if (action.target === action.playerId || !kicked) return unchanged(prev);
  room.banned.push(kicked.token);
  if (kicked.accountId) room.bannedAccounts.push(kicked.accountId);
  removePlayer(room, action.target);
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
  if (!player || (player.lastReact > 0 && now - player.lastReact < CONFIG.REACT_MIN_MS)) return unchanged(prev);
  // 0 means "never reacted", so a reaction at time 0 is stored as 1.
  player.lastReact = now || 1;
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
