import { changed, notHost, unchanged } from "../room-state/action-handler";
import type { PhaseClock } from "../room-state/phases";
import { connectedIds, isHost } from "../room-state/seats";
import type { FindOutcome, OpenRound, RevealedRound, RoundsHandler, RoundsResult, RoundsRoom, RoundsRoomBase, RoundsRoomIn } from "./room";
import { pointsByPlayer, scoreRound } from "./scoring";

/** How long a reveal stays up before the next round starts by itself (the host's Next cuts it short). */
export const ROUND_REVEAL_MS = 30_000;

/**
 * How many not-counted entries a round keeps per player; later ones are dropped. The room is saved whole after every
 * action, so nothing a player can type without end may grow it.
 */
export const NOT_COUNTED_LIMIT = 50;

/**
 * A player found a name. It counts once per player in a round, for a player of the round, if it was received in time.
 * Either way the player is told what became of it, so the server never works that out again.
 */
export const recordFind: RoundsHandler<"find"> = ({ prev, room, action }) => {
  const { playerId } = action;
  if (room.phase !== "round") return findResult(prev, playerId, "too-late");
  const refusal = findEntryRefusal(room, playerId, action.receivedAt);
  if (refusal) return findResult(prev, playerId, refusal);
  const finds = (room.round.finds[playerId] ??= []);
  if (finds.some((found) => found.nameId === action.nameId)) return findResult(prev, playerId, "already-found");
  finds.push({ nameId: action.nameId, name: action.name });
  return findResult(room, playerId, "counted");
};

/** A player typed something that isn't a name for the initials: kept once per exact text, for that player only. */
export const recordNotCounted: RoundsHandler<"not-counted"> = ({ prev, room, action }) => {
  if (room.phase !== "round" || findEntryRefusal(room, action.playerId, action.receivedAt)) return unchanged(prev);
  const entries = (room.round.notCounted[action.playerId] ??= []);
  if (entries.length >= NOT_COUNTED_LIMIT || entries.includes(action.text)) return unchanged(prev);
  entries.push(action.text);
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

/** The host ends the game now: straight to the leaderboard with the scores so far. A round being played isn't scored. */
export const endByHost: RoundsHandler<"end"> = ({ prev, room, action }) => {
  if (!isHost(room, action.playerId)) return notHost(prev, action.playerId, "end the game");
  if (room.phase !== "round" && room.phase !== "reveal") return unchanged(prev);
  const { round, ...game } = room;
  return changed(finishGame(game));
};

/** The game's round at `index`, starting at `at`; the leaderboard when the game has no initials left for one. */
export function beginRoundOrFinish(game: GameTable, index: number, at: number, clock: PhaseClock): RoundsRoom {
  const initials = game.initials[index];
  if (initials === undefined) return finishGame(game);
  const round: OpenRound = { index, initials, playerIds: connectedIds(game), finds: {}, notCounted: {} };
  return { ...game, phase: "round", round, deadline: clock.after(at, game.settings.roundMs) };
}

function findResult(state: RoundsRoom, to: string, outcome: FindOutcome): RoundsResult {
  return { state, events: [{ type: "find-result", to, outcome }] };
}

type EntryRefusal = Extract<FindOutcome, "too-late" | "paused" | "not-in-round">;

/** Why the round being played doesn't take this player's entry; null when it does. */
function findEntryRefusal(room: RoundsRoomIn<"round">, playerId: string, receivedAt: number): EntryRefusal | null {
  if (!isReceivedInTime(room, receivedAt)) return room.paused ? "paused" : "too-late";
  if (!room.round.playerIds.includes(playerId)) return "not-in-round";
  return null;
}

/**
 * An entry counts by when the server received it, not by when its index lookup came back: before the round's
 * deadline, or, while the round is paused, before the pause began.
 */
function isReceivedInTime(room: RoundsRoomIn<"round">, receivedAt: number): boolean {
  const closedAt = room.deadline ?? room.paused?.since;
  return closedAt !== undefined && receivedAt < closedAt;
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
  return { ...table, phase: "final", deadline: null, paused: null };
}
