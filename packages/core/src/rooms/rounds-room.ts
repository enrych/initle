// A room that plays rounds: each round shows initials, and every player names what fits them, hidden from the others
// until the round ends.
import type { ActionContext } from "./action-handler";
import type { KickedEvent, ReduceResult, RoomAction, RoomBase, RoomPhase } from "./types";
import { DEFAULT_ROUNDS_SETTINGS, type RoundsSettings } from "./settings";

/** entities.id in D1. */
export type EntityId = number;

/**
 * An entity as the game shows it for a round's initials: its id, its label, the `alias` that fits the initials (the
 * one it was named by, or for one nobody named, its label when that fits, else its first alias that does: "Saint
 * Augustine" under SA), and its `entityClass`, our own broad group ("person", "film"), named by the import.
 */
export type NamedEntity = { entityId: EntityId; label: string; alias: string; entityClass: string };

/** An entity named in a round: who named it, and what it scored for each of them. */
export type ScoredEntity = NamedEntity & { finderIds: string[]; points: number };

/** A round while it is played. */
export type OpenRound = {
  /** 0-based. */
  index: number;
  initials: string;
  /** Who plays this round: the game's players who were here when it began, or came back while it ran. */
  playerIds: string[];
  /** What each player has found, in the order they found it. Only players of this round, and only those with a find. */
  finds: Record<string, NamedEntity[]>;
};

/** A round once its clock has run out and it is scored. */
export type RevealedRound = Omit<OpenRound, "finds"> & {
  names: ScoredEntity[];
  /** Well-known names nobody found, as the server picked them. */
  misses: NamedEntity[];
};

/** A game is on. `initials`: its draws, one per round, as the server made them when it started. */
type GameOn<P extends string, R> = { phase: P; initials: string[]; round: R };

/** What a rounds room keeps in every phase. */
export type RoundsRoomBase = RoomBase & { settings: RoundsSettings };

/** A room has a round exactly while one is played or revealed; between games only the seats and their scores stay. */
export type RoundsRoom = RoundsRoomBase & ({ phase: "lobby" | "final" } | GameOn<"round", OpenRound> | GameOn<"reveal", RevealedRound>);

export type RoundsRoomIn<P extends RoomPhase> = Extract<RoundsRoom, { phase: P }>;

export type RoundsAction =
  | RoomAction
  | ({ type: "settings"; playerId: string } & Partial<RoundsSettings>)
  /** `initials`: the server's draw for this game, one per round, none twice. */
  | { type: "start"; playerId: string; initials: string[] }
  /**
   * Server-only: the player's entry, already checked against the names data. `receivedAt`: when the server got the
   * entry, stamped before that lookup.
   */
  | ({ type: "find"; playerId: string; receivedAt: number } & NamedEntity)
  /** Server-only: sent once the round's clock has run out. `misses`: well-known names nobody found. */
  | { type: "round-end"; misses: NamedEntity[] };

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
    phase: "lobby",
    deadline: null,
    banned: [],
    bannedAccounts: [],
    ownerId: null,
    ownerAccountId: null,
    invites: [],
    paused: null,
  };
}
