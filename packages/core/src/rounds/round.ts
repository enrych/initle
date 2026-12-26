import { changed, notHost, unchanged } from "../room-state/action-handler";
import type { PhaseClock } from "../room-state/phases";
import { isHost } from "../room-state/seats";
import { banSeat } from "../room/seating";
import type { Round, RoundsHandler, RoundsRoom } from "./room";
import { pointsByPlayer, scoreRound } from "./scoring";

/** How long a reveal stays up before the next round starts by itself (the host's Next cuts it short). */
export const ROUND_REVEAL_MS = 30_000;

/** A player found a name. Each name counts once per player in a round, and only while the round's clock runs. */
export const recordFind: RoundsHandler<"find"> = ({ prev, room, action, now }) => {
  const round = room.round;
  const clockEnd = roundClockEnd(room);
  if (!round || clockEnd === null || now >= clockEnd) return unchanged(prev);
  if (!round.playerIds.includes(action.playerId)) return unchanged(prev);
  const finds = (round.finds[action.playerId] ??= []);
  if (finds.some((found) => found.nameId === action.nameId)) return unchanged(prev);
  finds.push({ nameId: action.nameId, name: action.name });
  return changed(room);
};

/** The round's clock has run out: score it and show who found what. The reveal starts when the round was due to end. */
export const endRound: RoundsHandler<"round-end"> = ({ prev, room, action, now, clock }) => {
  const round = room.round;
  const clockEnd = roundClockEnd(room);
  if (!round || clockEnd === null || now < clockEnd) return unchanged(prev);
  const names = scoreRound(round.playerIds, round.finds);
  awardPoints(room, pointsByPlayer(round.playerIds, names));
  round.reveal = { names, misses: action.misses };
  room.phase = "reveal";
  room.deadline = clock.after(clockEnd, ROUND_REVEAL_MS);
  return changed(room);
};

/**
 * The alarm: a reveal whose time is up moves on. A round is never ended here: the server ends it with `round-end`,
 * which carries the names nobody found.
 */
export const tick: RoundsHandler<"tick"> = ({ prev, room, now, clock }) => {
  const round = room.round;
  if (!round || room.phase !== "reveal" || room.deadline === null || now < room.deadline) return unchanged(prev);
  endReveal(room, round, room.deadline, clock);
  return changed(room);
};

/** The host ends the reveal now. A round always runs its full time. */
export const nextByHost: RoundsHandler<"next"> = ({ prev, room, action, now, clock }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "skip ahead");
  const round = room.round;
  if (!round || room.phase !== "reveal" || room.paused) return unchanged(prev);
  endReveal(room, round, now, clock);
  return changed(room);
};

/** The host removes a player, who can't rejoin with that token or account; their round entries go with them. */
export const kickPlayer: RoundsHandler<"kick"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "remove players");
  const kicked = room.players[action.target];
  if (action.target === action.playerId || !kicked) return unchanged(prev);
  banSeat(room, kicked);
  if (room.round) forgetRoundEntries(room.round, kicked.id);
  return changed(room, [{ type: "kicked", playerId: kicked.id }]);
};

export function beginRound(room: RoundsRoom, index: number, at: number, clock: PhaseClock): void {
  room.round = { index, initials: room.initials[index]!, playerIds: [...room.order], finds: {}, reveal: null };
  room.phase = "round";
  room.deadline = clock.after(at, room.settings.roundMs);
}

/** When the round being played stops taking finds; null when no round's clock is running (no round, or a paused one). */
const roundClockEnd = (room: RoundsRoom): number | null => (room.phase === "round" ? room.deadline : null);

function awardPoints(room: RoundsRoom, points: Record<string, number>): void {
  for (const [playerId, roundPoints] of Object.entries(points)) room.players[playerId]!.score += roundPoints;
}

/** The next round, or the leaderboard after the last one. */
function endReveal(room: RoundsRoom, revealed: Round, at: number, clock: PhaseClock): void {
  const nextIndex = revealed.index + 1;
  if (nextIndex < room.initials.length) beginRound(room, nextIndex, at, clock);
  else finishGame(room);
}

/** The game is over: only the scores stay, for the leaderboard. */
function finishGame(room: RoundsRoom): void {
  room.phase = "final";
  room.deadline = null;
  room.round = null;
  room.initials = [];
}

/**
 * Before the round is scored, it is scored as if the player never played it. In a reveal, the player leaves the
 * names' finders (a name nobody else found goes too), but the points the others scored stand.
 */
function forgetRoundEntries(round: Round, playerId: string): void {
  round.playerIds = round.playerIds.filter((id) => id !== playerId);
  delete round.finds[playerId];
  if (!round.reveal) return;
  const names = round.reveal.names.map((name) => ({ ...name, finderIds: name.finderIds.filter((id) => id !== playerId) }));
  round.reveal.names = names.filter((name) => name.finderIds.length > 0);
}
