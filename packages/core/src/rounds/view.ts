// What one player (or the stage screen, me = "") may see of a room that plays rounds. While a round is played, a
// view carries the viewer's own finds and, of everyone else, only how many they have.
import { type Standing, buildViewInvites, buildViewSeats, rankSeatsByScore } from "../room-state/view";
import type { Paused, ViewInvite, ViewSeat } from "../types";
import type { IndexedName, Round, RoundReveal, RoundsPhase, RoundsRoom } from "./room";
import { pointsByPlayer } from "./scoring";
import type { RoundsSettings } from "./settings";

export type RoundsViewPlayer = ViewSeat & {
  /** How many names the player has found in the current round. */
  foundCount: number;
};

export type RoundsView = {
  code: string;
  /** "" for the stage screen. */
  me: string;
  hostId: string | null;
  phase: RoundsPhase;
  settings: RoundsSettings;
  deadline: number | null;
  paused: Paused | null;
  serverNow: number;
  players: RoundsViewPlayer[];
  /** Invites for the lobby; gone once the friend holds a seat. */
  invites: ViewInvite[];
  /** The round being played or revealed. `playerIds`: who plays it; anyone else seated plays from the next round. */
  round: null | { index: number; total: number; initials: string; playerIds: string[]; myFinds: IndexedName[] };
  /** Once the round has ended: who found what, the names nobody found, and each round player's points for the round. */
  reveal: null | (RoundReveal & { pointsByPlayer: Record<string, number> });
  /** The game's leaderboard, once it is over. */
  standings: null | Standing[];
};

export function toRoundsView(room: RoundsRoom, me: string, now: number): RoundsView {
  const round = room.round;
  const players = buildViewPlayers(room, round);
  const invites = buildViewInvites(room, me, now);
  const viewRound = round ? buildViewRound(room, round, me) : null;
  const reveal = round?.reveal ? buildViewReveal(round, round.reveal) : null;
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
    round: viewRound,
    reveal,
    standings,
  };
}

function buildViewPlayers(room: RoundsRoom, round: Round | null): RoundsViewPlayer[] {
  return buildViewSeats(room).map((seat) => ({ ...seat, foundCount: round?.finds[seat.id]?.length ?? 0 }));
}

function buildViewRound(room: RoundsRoom, round: Round, me: string): NonNullable<RoundsView["round"]> {
  return { index: round.index, total: room.initials.length, initials: round.initials, playerIds: round.playerIds, myFinds: round.finds[me] ?? [] };
}

function buildViewReveal(round: Round, reveal: RoundReveal): NonNullable<RoundsView["reveal"]> {
  return { ...reveal, pointsByPlayer: pointsByPlayer(round.playerIds, reveal.names) };
}
