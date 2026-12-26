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

/** A name found in a round: who found it, in seat order, and what it scored for each of them. */
export type ScoredName = IndexedName & { finderIds: string[]; points: number };

/** What a round came to. `misses`: well-known names nobody found, as the server picked them. */
export type RoundReveal = { names: ScoredName[]; misses: IndexedName[] };

export type Round = {
  /** 0-based. */
  index: number;
  initials: string;
  /** Who plays this round: everyone seated when it began. A player who joins later plays from the next round. */
  playerIds: string[];
  /** What each player has found, in the order they found it. Only players of this round, and only those with a find. */
  finds: Record<string, IndexedName[]>;
  /** Null while the round is played; set when it ends. */
  reveal: RoundReveal | null;
};

export type RoundsPhase = typeof LOBBY_PHASE | "round" | "reveal" | "final";

export type RoundsRoom = RoomBase & {
  phase: RoundsPhase;
  settings: RoundsSettings;
  /** The game's initials, one per round, as the server drew them when it started; empty when no game is on. */
  initials: string[];
  /** The round being played or revealed; null when no game is on. */
  round: Round | null;
};

export type RoundsAction =
  | RoomAction
  | ({ type: "settings"; playerId: string } & Partial<RoundsSettings>)
  /** `initials`: the server's draw for this game, one per round, none twice. */
  | { type: "start"; playerId: string; initials: string[] }
  /** Server-only: the player's entry, already checked against the names index. */
  | ({ type: "find"; playerId: string } & IndexedName)
  /** Server-only: sent once the round's clock has run out. `misses`: well-known names nobody found. */
  | { type: "round-end"; misses: IndexedName[] };

export type RoundsHandler<T extends RoundsAction["type"]> = (
  context: ActionContext<Extract<RoundsAction, { type: T }>, RoundsRoom>,
) => ReduceResult<RoundsRoom, KickedEvent>;

export function initialRoundsRoom(code = ""): RoundsRoom {
  return {
    code,
    created: false,
    hostId: null,
    settings: { ...DEFAULT_ROUNDS_SETTINGS },
    players: {},
    order: [],
    phase: LOBBY_PHASE,
    deadline: null,
    initials: [],
    round: null,
    banned: [],
    bannedAccounts: [],
    ownerId: null,
    ownerAccountId: null,
    invites: [],
    paused: null,
  };
}
