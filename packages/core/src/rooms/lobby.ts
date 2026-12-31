import { isSameLetters } from "../names/letters";
import { changed, notEnoughPlayers, notHost, rejected, unchanged } from "./action-handler";
import { ensureHost, hasEnoughPlayers, isHost, openRoom, resetSeatsForNewGame } from "./seats";
import { type RoundsHandler, initialRoundsRoom } from "./rounds-room";
import { beginRoundOrFinish } from "./round";

export const createRoom: RoundsHandler<"create"> = ({ prev, room, action, now }) => {
  if (room.created) return unchanged(prev);
  return changed(openRoom(initialRoundsRoom(action.code), action, now));
};

/**
 * The host picks the game: how many rounds, how long each runs, and how many letters the initials have. A game under
 * way keeps what it started with.
 */
export const changeSettings: RoundsHandler<"settings"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "change settings");
  if (room.phase !== "lobby") return rejected(prev, action.playerId, "BAD_PHASE", "Settings can only change in the lobby.");
  const { roundCount = room.settings.roundCount, roundMs = room.settings.roundMs, letters = room.settings.letters } = action;
  if (roundCount === room.settings.roundCount && roundMs === room.settings.roundMs && isSameLetters(letters, room.settings.letters)) return unchanged(prev);
  room.settings = { roundCount, roundMs, letters };
  return changed(room);
};

/**
 * The host starts a game with `initials`, the server's draw: one per round. The draw is made for the round count the
 * server read, and the host can change that count while the server draws: a draw of another size is turned away.
 */
export const startGame: RoundsHandler<"start"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "start");
  if (room.phase !== "lobby") return rejected(prev, action.playerId, "BAD_PHASE", "Game already started.");
  if (!hasEnoughPlayers(room)) return notEnoughPlayers(prev, action.playerId);
  if (action.initials.length !== room.settings.roundCount) return rejected(prev, action.playerId, "TRY_AGAIN", "The rounds couldn't be set up, try again.");
  resetSeatsForNewGame(room);
  return changed(beginRoundOrFinish({ ...room, initials: [...action.initials] }, 0, now, clock));
};

export const playAgain: RoundsHandler<"again"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "restart");
  if (room.phase !== "final") return rejected(prev, action.playerId, "BAD_PHASE", "The game isn't over yet.");
  resetSeatsForNewGame(room);
  room.phase = "lobby";
  ensureHost(room);
  return changed(room);
};
