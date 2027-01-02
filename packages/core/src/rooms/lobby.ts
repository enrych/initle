import { isSameLevels } from "../names/levels";
import { changed, notEnoughPlayers, notHost, rejected, unchanged } from "./action-handler";
import { ensureHost, hasEnoughPlayers, isHost, openRoom, resetSeatsForNewGame } from "./seats";
import { type RoundsHandler, initialRoundsRoom } from "./rounds-room";
import { beginRoundOrFinish } from "./round";

/** What the host is told when the server couldn't set a game's rounds up: starting again may work. */
export const ROUNDS_NOT_SET_UP = "The rounds couldn't be set up, try again.";

export const createRoom: RoundsHandler<"create"> = ({ prev, room, action, now }) => {
  if (room.created) return unchanged(prev);
  return changed(openRoom(initialRoundsRoom(action.code), action, now));
};

/**
 * The host picks the game: how many rounds, how long each runs, and the levels the initials are drawn from. A game under
 * way keeps what it started with.
 */
export const changeSettings: RoundsHandler<"settings"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "change settings");
  if (room.phase !== "lobby") return rejected(prev, action.playerId, "BAD_PHASE", "Settings can only change in the lobby.");
  const { roundCount = room.settings.roundCount, roundMs = room.settings.roundMs, levels = room.settings.levels } = action;
  if (roundCount === room.settings.roundCount && roundMs === room.settings.roundMs && isSameLevels(levels, room.settings.levels)) return unchanged(prev);
  room.settings = { roundCount, roundMs, levels };
  return changed(room);
};

/**
 * The host starts a game with `initials`, the server's draw: one per round, and when their stuck hints are due. The draw is made for the round count the
 * server read, and the host can change that count while the server draws: a draw of another size is turned away.
 */
export const startGame: RoundsHandler<"start"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "start");
  if (room.phase !== "lobby") return rejected(prev, action.playerId, "BAD_PHASE", "Game already started.");
  if (!hasEnoughPlayers(room)) return notEnoughPlayers(prev, action.playerId);
  if (action.initials.length !== room.settings.roundCount) return rejected(prev, action.playerId, "TRY_AGAIN", ROUNDS_NOT_SET_UP);
  resetSeatsForNewGame(room);
  return changed(beginRoundOrFinish({ ...room, initials: [...action.initials], stuckHintShownWithMsLeft: action.stuckHintShownWithMsLeft }, 0, now, clock));
};

export const playAgain: RoundsHandler<"again"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "restart");
  if (room.phase !== "final") return rejected(prev, action.playerId, "BAD_PHASE", "The game isn't over yet.");
  resetSeatsForNewGame(room);
  room.phase = "lobby";
  ensureHost(room);
  return changed(room);
};
