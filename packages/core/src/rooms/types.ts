/** A room waits in the lobby between games; a game plays rounds, each followed by its reveal, and ends on the leaderboard. */
export type RoomPhase = "lobby" | "round" | "reveal" | "final";

/** A seat in a room: who sits there and their score in the game. */
export type Seat = {
  id: string;
  /**
   * What finds this seat again: the server keeps a hash of the token the device sent here, never the token itself.
   * The reducer only compares these values. Never sent to any client.
   */
  token: string;
  name: string;
  /** The photo of the account's sign-in as it joined (avatar.ts); null for none and for guests. */
  photoUrl: string | null;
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

export type InviteStatus = "open" | "accepted" | "declined";

/** The account behind a seat, as the server looked it up from the token the device sent: private id and friend code. */
export type SeatAccount = { accountId: string; friendId: string };

/** A friend invited into this room (the Worker keeps the D1 row; this copy is for the lobby). */
export type RoomInvite = {
  id: string;
  /** The invitee's account (private) and friend code (shown, and for the picker). */
  accountId: string;
  friendId: string;
  name: string;
  at: number;
  status: InviteStatus;
  /** Null when the inviting seat has no account (a guest). */
  inviterAccountId: string | null;
  /** The Worker sent (or is sending) a push to at least one of the friend's browsers. */
  notified: boolean;
};

/** An invite as the Worker hands it over: who, under which D1 id, and whether it pushes them. */
export type InviteTarget = { id: string; accountId: string; friendId: string; name: string; notified?: boolean };

/** Set while the host has paused: how much time the current phase had left. */
export type Paused = { since: number; remaining: number | null; auto: boolean };

/** What a room keeps besides its game: its seats, host, invites and the current phase's timer. */
export type RoomBase = {
  code: string;
  created: boolean;
  hostId: string | null;
  players: Record<string, Seat>;
  /** Player ids in join order. */
  order: string[];
  phase: RoomPhase;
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

/** The actions of the room itself: its seats, host, invites and timer. The game adds its own. */
export type RoomAction =
  | { type: "create"; code: string; ownerAccountId?: string; invites?: InviteTarget[] }
  | { type: "join"; playerId: string; token: string; name: string; photoUrl: string | null; account?: SeatAccount | null }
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

/** The host removed this seat: the server closes its sockets. */
export type KickedEvent = { type: "kicked"; playerId: string };

export const ErrorCode = {
  NOT_HOST: "NOT_HOST",
  BAD_PHASE: "BAD_PHASE",
  ROOM_FULL: "ROOM_FULL",
  ROOM_NOT_FOUND: "ROOM_NOT_FOUND",
  NOT_ENOUGH_PLAYERS: "NOT_ENOUGH_PLAYERS",
  RATE_LIMITED: "RATE_LIMITED",
  UNKNOWN_PLAYER: "UNKNOWN_PLAYER",
  BAD_MESSAGE: "BAD_MESSAGE",
  BAD_NAME: "BAD_NAME",
  BANNED: "BANNED",
  /** A game is on: a new seat can only be taken in the lobby. */
  GAME_IN_PROGRESS: "GAME_IN_PROGRESS",
  /** The server couldn't set the game up: nothing changed, try again. */
  TRY_AGAIN: "TRY_AGAIN",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

/** `to`: the player to tell; null when the action came from no seat (a Worker call). */
type ReduceError = { to: string | null; code: ErrorCode; message: string };

export type ReduceResult<R, E> = { state: R; events: E[]; error?: ReduceError };

/** A seat as every client sees it. */
export type ViewSeat = {
  id: string;
  name: string;
  photoUrl: string | null;
  /**
   * Friend code, so the invite picker can grey out who's already here. Null for a guest's seat, and for every seat in
   * the stage screen's view.
   */
  friendId: string | null;
  score: number;
  connected: boolean;
  host: boolean;
};

/**
 * An invite as the lobby shows it, by name only: the whole room and its stage screen see it, so a photo shows only once
 * the friend takes a seat. "expired" = open past INVITE_TTL_MS. friendId lets the picker leave out who's
 * already invited; expiresAt shows the time left; notified (only in the inviter's own view) says whether the friend
 * got a push ("Notified ✓"), or to share the link too.
 */
export type ViewInvite = { id: string; friendId: string; name: string; status: InviteStatus | "expired"; expiresAt: number; notified?: boolean };
