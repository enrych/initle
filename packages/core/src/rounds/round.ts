import { changed, notHost, unchanged } from "../room-state/action-handler";
import type { PhaseClock } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import { banSeat } from "../room/seating";
import type { OpenRound, RevealedRound, RoundsHandler, RoundsRoom, RoundsRoomBase, RoundsRoomIn } from "./room";
import { pointsByPlayer, scoreRound } from "./scoring";

/** How long a reveal stays up before the next round starts by itself (the host's Next cuts it short). */
export const ROUND_REVEAL_MS = 30_000;

/** A player found a name. Each name counts once per player in a round, and only while the round's clock runs. */
export const recordFind: RoundsHandler<"find"> = ({ prev, room, action, now }) => {
  if (room.phase !== "round" || room.deadline === null || now >= room.deadline) return unchanged(prev);
  const round = room.round;
  if (!round.playerIds.includes(action.playerId)) return unchanged(prev);
  const finds = (round.finds[action.playerId] ??= []);
  if (finds.some((found) => found.nameId === action.nameId)) return unchanged(prev);
  finds.push({ nameId: action.nameId, name: action.name });
  return changed(room);
};

/**
 * The round's clock has run out: score it and show who found what. The reveal and the round after it are timed from
 * when they really start, so a server that comes late (a slow index lookup, a late alarm) never eats into them.
 */
export const endRound: RoundsHandler<"round-end"> = ({ prev, room, action, now, clock }) => {
  if (room.phase !== "round" || room.deadline === null || now < room.deadline) return unchanged(prev);
  const { finds, ...played } = room.round;
  const names = scoreRound(played.playerIds, finds);
  awardPoints(room, pointsByPlayer(played.playerIds, names));
  const round: RevealedRound = { ...played, names, misses: action.misses };
  return changed({ ...room, phase: "reveal", round, deadline: clock.after(now, ROUND_REVEAL_MS) });
};

/**
 * The alarm: a reveal whose time is up moves on. A round is never ended here: the server ends it with `round-end`,
 * which carries the names nobody found.
 */
export const tick: RoundsHandler<"tick"> = ({ prev, room, now, clock }) => {
  if (room.phase !== "reveal" || room.deadline === null || now < room.deadline) return unchanged(prev);
  return changed(endReveal(room, now, clock));
};

/** The host ends the reveal now. A round always runs its full time. */
export const nextByHost: RoundsHandler<"next"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "skip ahead");
  if (room.phase !== "reveal" || room.paused) return unchanged(prev);
  return changed(endReveal(room, now, clock));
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

/** The game's round at `index`, starting at `at`; the leaderboard when the game has no initials left for one. */
export function beginRoundOrFinish(game: GameTable, index: number, at: number, clock: PhaseClock): RoundsRoom {
  const initials = game.initials[index];
  if (initials === undefined) return finishGame(game);
  const round: OpenRound = { index, initials, playerIds: [...game.order], finds: {} };
  return { ...game, phase: "round", round, deadline: clock.after(at, game.settings.roundMs) };
}

/** A room and its game's initials, between two of its rounds. */
type GameTable = RoundsRoomBase & { initials: string[] };

function awardPoints(room: RoundsRoom, points: Record<string, number>): void {
  for (const [playerId, roundPoints] of Object.entries(points)) room.players[playerId]!.score += roundPoints;
}

function endReveal(room: RoundsRoomIn<"reveal">, at: number, clock: PhaseClock): RoundsRoom {
  const { round, ...game } = room;
  return beginRoundOrFinish(game, round.index + 1, at, clock);
}

function finishGame(game: GameTable): RoundsRoom {
  const { initials, ...table } = game;
  return { ...table, phase: "final", deadline: null };
}

/** The round is scored as if the player never played it. */
function forgetPlayer(round: OpenRound, playerId: string): void {
  round.playerIds = round.playerIds.filter((id) => id !== playerId);
  delete round.finds[playerId];
}

/** The player leaves the names' finders, and a name nobody else found goes too. The points the others scored stand. */
function forgetFinder(round: RevealedRound, playerId: string): void {
  round.playerIds = round.playerIds.filter((id) => id !== playerId);
  const names = round.names.map((name) => ({ ...name, finderIds: name.finderIds.filter((id) => id !== playerId) }));
  round.names = names.filter((name) => name.finderIds.length > 0);
}
