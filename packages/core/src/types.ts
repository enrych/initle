/** Pack ids are short lowercase words (packs.id in D1). */
export type PackId = string;

export type RoundType = "crack" | "fake";

export type Puzzle = {
  id: string;
  pack: PackId;
  text: string;
  hint: string;
  aliases: string[];
  /** "About this": a short blurb in our own words, shown only once the puzzle has ended. Absent: none. */
  about?: string;
};

export type Phase =
  | "lobby"
  | "intro"
  | "play"
  | "write"
  | "vote"
  | "reveal"
  | "scoreboard"
  | "race"
  | "final";

/** A seat in a room, whatever game it plays: who sits there and their score in the game. */
export type Seat = {
  id: string;
  /**
   * What finds this seat again: the server keeps a hash of the device token here, never the token itself. The reducer
   * only compares these values. Never sent to any client.
   */
  token: string;
  name: string;
  avatar: string;
  /**
   * The account's private id (players.account_id): one seat per account. Null for guests. Server-only: never in a
   * view.
   */
  accountId: string | null;
  /** The account's friend code as it joined (shown, and for the invite picker); null for guests. */
  friendId: string | null;
  score: number;
  connected: boolean;
  joinedAt: number;
};

/** A seat in a Classic or Race room. */
export type Player = Seat & {
  /** Timestamps of recent guesses, for rate limiting. */
  guessTimes: number[];
  /** When the player last reacted, for rate limiting; null for never. */
  lastReact: number | null;
  /** Award counters for end-of-game titles. */
  stats: { solves: number; firstSolves: number; fooled: number; foundReal: number; fastest: number | null };
};

export type Solve = { stage: number; order: number; points: number; at: number };

export type FakeOption = { id: string; text: string; authors: string[]; real: boolean; hidden: boolean };

export type RoundState = {
  /** 0-based. */
  index: number;
  type: RoundType;
  item: Puzzle;
  startedAt: number;
  /** 0..STAGES-1. */
  stage: number;
  multiplier: number;
  locked: Record<string, number[]>;
  solves: Record<string, Solve>;
  fakes: Record<string, string>;
  options: FakeOption[] | null;
  votes: Record<string, string>;
  /** Points awarded per player at reveal. */
  awarded: Record<string, number> | null;
  skipped: boolean;
};

export type Settings = {
  mode: import("./config").GameMode;
  raceMs: number;
  packs: PackId[];
  rounds: number;
  /** Which round types are in the mix (at least one is always on). */
  crack: boolean;
  fake: boolean;
  family: boolean;
  speed: import("./config").Speed;
  timers: import("./config").Timers;
};

export type RaceRun = {
  idx: number;
  stage: number;
  locked: number[];
  solved: number;
  points: number;
  guesses: number;
  /** The puzzle that just ended for this player. */
  last: { answer: string; solved: boolean; points: number } | null;
  /** The current puzzle, kept whole so a content edit can't change it mid-play. Never sent as is. */
  item: { text: string; hint: string; pack: PackId; aliases: string[] };
};

/**
 * `pool`: ids of the puzzles this race draws from, frozen at the start (racePool), so a content edit mid-race
 * can't change the sequence. Each player's puzzle at an index comes from it by seed (raceItem).
 * `items`: those puzzles whole, as the server drew them from its packs at the start: the race looks its
 * puzzles up here, never in the catalogue.
 */
export type RaceState = { packs: PackId[]; seed: number; endsAt: number; runs: Record<string, RaceRun>; pool: string[]; items: Puzzle[] };

export type InviteStatus = "open" | "accepted" | "declined";

/** The account behind a seat, as the server looked it up from the device token: private id and friend code. */
export type SeatAccount = { accountId: string; friendId: string };

/** A friend invited into this room (the Worker keeps the D1 row; this copy is for the lobby). */
export type RoomInvite = {
  id: string;
  /** The invitee's account (private) and friend code (shown, and for the picker). */
  accountId: string;
  friendId: string;
  name: string;
  avatar: string;
  at: number;
  status: InviteStatus;
  /** Null when the inviting seat has no account (a guest). */
  inviterAccountId: string | null;
  /** The Worker sent (or is sending) a push to at least one of the friend's browsers. */
  notified: boolean;
};

/** An invite as the Worker hands it over: who, under which D1 id, and whether it pushes them. */
export type InviteTarget = { id: string; accountId: string; friendId: string; name: string; avatar: string; notified?: boolean };

/** Set while the host has paused: how much time the current phase had left. */
export type Paused = { since: number; remaining: number | null; auto: boolean };

/** What every room keeps, whatever game it plays: its seats, host, invites and the current phase's timer. */
export type RoomBase<S extends Seat = Seat> = {
  code: string;
  created: boolean;
  hostId: string | null;
  players: Record<string, S>;
  /** Player ids in join order. */
  order: string[];
  /** "lobby" while the room waits for a game; each game names its own phases after that. */
  phase: string;
  deadline: number | null;
  /** Seat tokens (hashes, as `Seat.token`) of kicked players. */
  banned: string[];
  /** Kicked accounts, so they can't rejoin from another device. */
  bannedAccounts: string[];
  /** First player to join; gets host back if they return while in the lobby. */
  ownerId: string | null;
  /** Account that created the room: its seat becomes owner (and lobby host) whenever it joins. */
  ownerAccountId: string | null;
  invites: RoomInvite[];
  paused: Paused | null;
};

/** A Classic or Race room. */
export type Room = RoomBase<Player> & {
  settings: Settings;
  /** Display names of packs in settings (resolved by the server). */
  packNames: Record<PackId, string>;
  phase: Phase;
  round: RoundState | null;
  plan: RoundType[];
  pool: Puzzle[];
  seed: number;
  /** Scores before the last reveal, for scoreboard deltas. */
  prevScores: Record<string, number>;
  gamesPlayed: number;
  race: RaceState | null;
};

/** The actions every room takes, whatever game it plays. */
export type RoomAction =
  | { type: "create"; code: string; ownerAccountId?: string; invites?: InviteTarget[] }
  | { type: "join"; playerId: string; token: string; name: string; avatar: string; account?: SeatAccount | null }
  /**
   * Server-only (Worker RPC): inviterToken (a seat token, as `Seat.token`) must hold a seat in this room. `inviter` is the account the Worker
   * verified for that token: it refreshes a seat taken before the profile existed.
   */
  | { type: "invite"; inviterToken: string; list: InviteTarget[]; inviter?: SeatAccount }
  | { type: "invite-status"; inviteId: string; status: "accepted" | "declined" }
  | { type: "leave"; playerId: string }
  | { type: "pause"; playerId: string }
  | { type: "resume"; playerId: string }
  | { type: "next"; playerId: string }
  | { type: "end"; playerId: string }
  | { type: "host"; playerId: string; target: string }
  | { type: "kick"; playerId: string; target: string }
  | { type: "again"; playerId: string }
  | { type: "tick" };

export type Action =
  | RoomAction
  | {
      type: "settings";
      playerId: string;
      packs?: PackId[];
      packNames?: Record<PackId, string>;
      rounds?: number;
      crack?: boolean;
      fake?: boolean;
      family?: boolean;
      speed?: import("./config").Speed;
      timers?: Partial<import("./config").Timers>;
      mode?: Settings["mode"];
      raceMs?: number;
      /** Server-resolved puzzles when packs change mid-game. */
      pool?: Puzzle[];
    }
  | { type: "start"; playerId: string; items: Puzzle[]; seed: number; packNames?: Record<PackId, string> }
  | { type: "guess"; playerId: string; text: string }
  | { type: "fake"; playerId: string; text: string }
  | { type: "vote"; playerId: string; option: string }
  | { type: "react"; playerId: string; emoji: string }
  | { type: "hide"; playerId: string; target: string }
  | { type: "skip"; playerId: string }
  | { type: "race"; playerId: string; index: number; guess?: string; reveal?: boolean; skip?: boolean };

/** The host removed this seat: the server closes its sockets. */
export type KickedEvent = { type: "kicked"; playerId: string };

export type GameEvent =
  | { type: "guess-result"; to: string; newlyLocked: number; solved: boolean; points: number }
  | { type: "solve"; playerId: string; stage: number; first: boolean }
  | { type: "reaction"; playerId: string; emoji: string }
  | KickedEvent
  | { type: "accepted"; to: string; what: "fake" | "vote"; slot?: number };

export type ErrorCode =
  | "NOT_HOST"
  | "BAD_PHASE"
  | "ROOM_FULL"
  | "ROOM_NOT_FOUND"
  | "NOT_ENOUGH_PLAYERS"
  | "RATE_LIMITED"
  | "UNKNOWN_PLAYER"
  | "BAD_MESSAGE"
  | "BAD_NAME"
  | "BAD_TEXT"
  | "REAL_ANSWER"
  | "NO_ITEMS"
  | "UNKNOWN_PACK"
  | "BANNED"
  /** A game is on: a new seat can only be taken in the lobby. */
  | "GAME_IN_PROGRESS"
  /** The server couldn't load puzzles (D1 trouble): nothing changed, try again. */
  | "TRY_AGAIN";

/** `to`: the player to tell; null when the action came from no seat (a Worker call). */
export type ReduceError = { to: string | null; code: ErrorCode; message: string };

export type ReduceResult<R = Room, E = GameEvent> = { state: R; events: E[]; error?: ReduceError };

export type BoardTile =
  | {
      kind: "word";
      index: number;
      initial: string;
      /** null = length hidden. */
      len: number | null;
      /** Revealed characters by position; null = hidden. */
      chars: (string | null)[];
      dim: boolean;
      /** Locked by this player. */
      mine: boolean;
    }
  | { kind: "punct"; text: string };

/** A seat as every client sees it, whatever game the room plays. */
export type ViewSeat = {
  id: string;
  name: string;
  avatar: string;
  /** Friend code, so the invite picker can grey out who's already here. */
  friendId: string | null;
  score: number;
  connected: boolean;
  host: boolean;
};

export type ViewPlayer = ViewSeat & {
  /** Words locked during play. */
  progress: number;
  /** Done with the current phase's task (solved / wrote / voted). */
  ready: boolean;
};

/**
 * An invite as the lobby shows it. "expired" = open past INVITE_TTL_MS. friendId lets the picker leave out who's
 * already invited; expiresAt shows the time left; notified (only in the inviter's own view) says whether the friend
 * got a push ("Notified ✓"), or to share the link too.
 */
export type ViewInvite = { id: string; friendId: string; name: string; avatar: string; status: InviteStatus | "expired"; expiresAt: number; notified?: boolean };

export type Award = { title: string; playerId: string; detail: string };

export type View = {
  code: string;
  /** "" for the stage screen. */
  me: string;
  hostId: string | null;
  phase: Phase;
  settings: Settings;
  packNames: Record<PackId, string>;
  deadline: number | null;
  paused: Paused | null;
  serverNow: number;
  players: ViewPlayer[];
  /** Invites for the lobby; gone once the friend holds a seat. */
  invites: ViewInvite[];
  round: null | {
    index: number;
    total: number;
    type: RoundType;
    stage: number;
    stages: number;
    pack: string;
    hint: string | null;
    wordCount: number;
    multiplier: number;
    board: BoardTile[];
    mySolve: Solve | null;
    myFake: string | null;
    options: { id: string; text: string; mine: boolean }[] | null;
    myVote: string | null;
  };
  reveal: null | {
    answer: string;
    hint: string;
    /** "About this", or null when the puzzle has none. */
    about: string | null;
    skipped: boolean;
    results: { id: string; points: number; stage: number | null; locked: number }[];
    options: { id: string; text: string; real: boolean; hidden: boolean; authors: string[]; voters: string[] }[] | null;
  };
  standings: null | { id: string; score: number; delta: number; rank: number }[];
  awards: Award[] | null;
  race: null | {
    endsAt: number;
    /** Joined after the start: watches this race, plays the next. */
    sittingOut: boolean;
    puzzle: { index: number; pack: string; wordCount: number; board: BoardTile[]; stage: number; hint: string | null } | null;
    last: RaceRun["last"];
    scores: (import("./race/rules").RaceScore & { rank: number })[];
  };
};
