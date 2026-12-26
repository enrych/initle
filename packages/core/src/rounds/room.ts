// A room that plays rounds: each round shows initials, and every player names what fits them, hidden from the others
// until the round ends.
import type { ActionContext } from "../room-state/action-handler";
import { LOBBY_PHASE } from "../room-state/phases";
import type { KickedEvent, ReduceResult, RoomAction, RoomBase } from "../types";
import { DEFAULT_ROUNDS_SETTINGS, type RoundsSettings } from "./settings";

/** names.id in D1. */
export type NameId = number;

/** A name from the names index, as the server looked it up: its id and how it is shown. */
export type IndexedName = { nameId: NameId; name: string };

/** A name found in a round: who found it, and what it scored for each of them. */
export type ScoredName = IndexedName & { finderIds: string[]; points: number };

/** A round while it is played. */
export type OpenRound = {
  /** 0-based. */
  index: number;
  initials: string;
  /** Who plays this round: the game's players who were here when it began, or came back while it ran. */
  playerIds: string[];
  /** What each player has found, in the order they found it. Only players of this round, and only those with a find. */
  finds: Record<string, IndexedName[]>;
  /**
   * What each player typed that didn't count, as typed, for their own "Should count" reports in the reveal. Only
   * players of this round, and only those with such an entry.
   */
  notCounted: Record<string, string[]>;
};

/** A round once its clock has run out and it is scored. */
export type RevealedRound = Omit<OpenRound, "finds"> & {
  names: ScoredName[];
  /** Well-known names nobody found, as the server picked them. */
  misses: IndexedName[];
};

/** A game is on. `initials`: its draws, one per round, as the server made them when it started. */
type GameOn<P extends string, R> = { phase: P; initials: string[]; round: R };

/** What a rounds room keeps in every phase. */
export type RoundsRoomBase = RoomBase & { settings: RoundsSettings };

/** A room has a round exactly while one is played or revealed; between games only the seats and their scores stay. */
export type RoundsRoom = RoundsRoomBase & ({ phase: typeof LOBBY_PHASE | "final" } | GameOn<"round", OpenRound> | GameOn<"reveal", RevealedRound>);

export type RoundsPhase = RoundsRoom["phase"];

export type RoundsRoomIn<P extends RoundsPhase> = Extract<RoundsRoom, { phase: P }>;

export type RoundsAction =
  | RoomAction
  | ({ type: "settings"; playerId: string } & Partial<RoundsSettings>)
  /** `initials`: the server's draw for this game, one per round, none twice. */
  | { type: "start"; playerId: string; initials: string[] }
  /**
   * Server-only: the player's entry, already checked against the names index. `receivedAt`: when the server got the
   * entry, stamped before that lookup.
   */
  | ({ type: "find"; playerId: string; receivedAt: number } & IndexedName)
  /** Server-only: an entry the names index didn't accept, as typed. `receivedAt`: as for `find`. */
  | { type: "not-counted"; playerId: string; text: string; receivedAt: number }
  /** Server-only: sent once the round's clock has run out. `misses`: well-known names nobody found. */
  | { type: "round-end"; misses: IndexedName[] };

/** What became of a name a player found. */
export type FindOutcome = "counted" | "already-found" | "too-late" | "paused" | "not-in-round";

/** Told to the player who typed the name, and nobody else. */
export type FindResultEvent = { type: "find-result"; to: string; outcome: FindOutcome };

export type RoundsEvent = KickedEvent | FindResultEvent;

export type RoundsResult = ReduceResult<RoundsRoom, RoundsEvent>;

export type RoundsHandler<T extends RoundsAction["type"]> = (context: ActionContext<Extract<RoundsAction, { type: T }>, RoundsRoom>) => RoundsResult;

export function initialRoundsRoom(code: string): RoundsRoom {
  return {
    code,
    created: false,
    hostId: null,
    settings: { ...DEFAULT_ROUNDS_SETTINGS },
    players: {},
    order: [],
    phase: LOBBY_PHASE,
    deadline: null,
    banned: [],
    bannedAccounts: [],
    ownerId: null,
    ownerAccountId: null,
    invites: [],
    paused: null,
  };
}
