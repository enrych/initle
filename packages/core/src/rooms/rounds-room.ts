// A room that plays rounds: each round shows initials, and every player names what fits them, hidden from the others
// until the round ends.
import type { ActionContext } from "./action-handler";
import type { KickedEvent, ReduceResult, RoomAction, RoomBase, RoomPhase } from "./types";
import { DEFAULT_ROUNDS_SETTINGS, type RoundsSettings } from "./settings";

/** entities.id in D1. */
export type EntityId = number;

/**
 * An entity as the game shows it for a round's initials: its id, the `alias` that fits the initials (the
 * one it was named by, or for one nobody named, its naturalAlias there: "Schwarzenegger" under S), and its `entityClass`, our own broad group ("person", "film"), named by the import.
 */
export type NamedEntity = { entityId: EntityId; alias: string; entityClass: string };

/**
 * What a player with nothing counted is told fits a round, as GET /api/stuck-hints/:initials answers: the entity
 * classes most common among its best answers (`entityClasses`, commonest first), never a name. A round's start says
 * only when it is due (its `stuckHintShownWithMsLeft`: once the round's clock has that or less left); the page asks
 * for it then, so no start waits on it.
 */
export type StuckHint = { entityClasses: string[] };

/**
 * Where a start carried the whole hint before pages asked for it (#359): null, which a page still open from before
 * shows as no hint instead of failing on. Goes once those pages have reloaded.
 */
export type RetiredStuckHint = { stuckHint: null };
export const RETIRED_STUCK_HINT: RetiredStuckHint = { stuckHint: null };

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

/**
 * A game is on. `initials`: its draws, one per round, as the server made them when it started;
 * `stuckHintShownWithMsLeft`: when each round's stuck hint is due, null in a game started before rounds said so.
 */
type GameOn<P extends string, R> = { phase: P; initials: string[]; stuckHintShownWithMsLeft: number | null; round: R };

/** What a rounds room keeps in every phase. */
export type RoundsRoomBase = RoomBase & { settings: RoundsSettings };

/** A room has a round exactly while one is played or revealed; between games only the seats and their scores stay. */
export type RoundsRoom = RoundsRoomBase & ({ phase: "lobby" | "final" } | GameOn<"round", OpenRound> | GameOn<"reveal", RevealedRound>);

export type RoundsRoomIn<P extends RoomPhase> = Extract<RoundsRoom, { phase: P }>;

export type RoundsAction =
  | RoomAction
  | ({ type: "settings"; playerId: string } & Partial<RoundsSettings>)
  /** `initials`: the server's draw for this game, one per round, none twice; `stuckHintShownWithMsLeft`: when a round's hint is due. */
  | { type: "start"; playerId: string; initials: string[]; stuckHintShownWithMsLeft: number }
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
