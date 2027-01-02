// What one player (or the stage screen, me = null) may see of a room that plays rounds. While a round is played, a
// view carries the viewer's own finds and, of everyone else, only how many they have.
import type { Paused, RoomPhase, ViewInvite, ViewSeat } from "./types";
import { type Standing, buildViewInvites, buildViewSeats, rankSeatsByScore } from "./seats-view";
import { type NamedEntity, RETIRED_STUCK_HINT, type RetiredStuckHint, type RevealedRound, type RoundsRoom, type RoundsRoomIn, type ScoredEntity } from "./rounds-room";
import { pointsByPlayer } from "./scoring";
import type { RoundsSettings } from "./settings";

export type RoundsViewPlayer = ViewSeat & {
  /** How many names the player has found in the current round. */
  foundCount: number;
};

export type RoundsView = {
  code: string;
  /** Null for the stage screen. */
  me: string | null;
  hostId: string | null;
  phase: RoomPhase;
  settings: RoundsSettings;
  deadline: number | null;
  paused: Paused | null;
  serverNow: number;
  players: RoundsViewPlayer[];
  /** Invites for the lobby; gone once the friend holds a seat. */
  invites: ViewInvite[];
  /**
   * The round being played or revealed. `playerIds`: who plays it; a seat that is away all round isn't in it.
   * `stuckHintShownWithMsLeft`: when the round's stuck hint is due, null in a game started before rounds said so.
   */
  round: null | ({ index: number; total: number; initials: string; playerIds: string[]; myFinds: NamedEntity[]; stuckHintShownWithMsLeft: number | null } & RetiredStuckHint);
  /** Once the round has ended: who found what, the names nobody found, and each round player's points for the round. */
  reveal: null | { names: ScoredEntity[]; misses: NamedEntity[]; pointsByPlayer: Record<string, number> };
  /** The game's leaderboard, once it is over. */
  standings: null | Standing[];
};

export function toRoundsView(room: RoundsRoom, me: string | null, now: number): RoundsView {
  const players = buildViewSeats(room, me).map((seat) => ({ ...seat, foundCount: findsOf(room, seat.id).length }));
  const invites = buildViewInvites(room, me, now);
  const round = room.phase === "round" || room.phase === "reveal" ? buildViewRound(room, me) : null;
  const reveal = room.phase === "reveal" ? buildViewReveal(room.round) : null;
  const standings = room.phase === "final" ? rankSeatsByScore(room) : null;
  return {
    code: room.code,
    me,
    hostId: room.hostId,
    phase: room.phase,
    settings: room.settings,
    deadline: room.deadline,
    paused: room.paused,
    serverNow: now,
    players,
    invites,
    round,
    reveal,
    standings,
  };
}

function buildViewRound(room: RoundsRoomIn<"round" | "reveal">, me: string | null): NonNullable<RoundsView["round"]> {
  const { index, initials, playerIds } = room.round;
  const myFinds = me === null ? [] : findsOf(room, me);
  return { index, total: room.initials.length, initials, playerIds, myFinds, stuckHintShownWithMsLeft: room.stuckHintShownWithMsLeft, ...RETIRED_STUCK_HINT };
}

function buildViewReveal(round: RevealedRound): NonNullable<RoundsView["reveal"]> {
  return { names: round.names, misses: round.misses, pointsByPlayer: pointsByPlayer(round.playerIds, round.names) };
}

/** What a player found in the current round; in a reveal, in the order the names are listed. */
function findsOf(room: RoundsRoom, playerId: string): NamedEntity[] {
  if (room.phase === "round") return room.round.finds[playerId] ?? [];
  if (room.phase !== "reveal") return [];
  const found = room.round.names.filter((name) => name.finderIds.includes(playerId));
  return found.map(({ entityId, alias, entityClass }) => ({ entityId, alias, entityClass }));
}
