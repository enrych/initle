// The HTTP API's contract between the Worker and the web app: the headers it reads, its error codes, the room
// socket's close codes, the push messages and the response bodies. Both sides deploy together (one Worker serves the
// app and the API), so a change here changes both in one release.
import type { BoardTile, Phase, Settings } from "./types";

/** The device's secret token: who the player is. */
export const TOKEN_HEADER = "x-initle-token";
/** The browser's IANA time zone: the player's "today". */
export const ZONE_HEADER = "x-time-zone";
/** Where the page runs, for analytics (is_installed_app). */
export const PLATFORM_HEADER = "x-initle-platform";
/** The D1 session bookmark: a request reads at least what this device last wrote. */
export const BOOKMARK_HEADER = "x-d1-bookmark";
/** The page's own host and protocol: where Google sends the browser back after sign-in. */
export const PAGE_HOST_HEADER = "x-initle-host";
export const PAGE_PROTO_HEADER = "x-initle-proto";

export const Platform = { WEB: "web", INSTALLED_APP: "installed_app" } as const;
export type Platform = (typeof Platform)[keyof typeof Platform];

/** Errors a client reacts to by code, not by message. */
export const ApiErrorCode = { TOO_MANY_PLAYERS: "TOO_MANY_PLAYERS" } as const;
export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];
export type ApiErrorBody = { error: string; code?: ApiErrorCode };

/** Why the room closed a socket for good: the client stops reconnecting. */
export const RoomCloseCode = { REPLACED: 4001, KICKED: 4003, NOT_FOUND: 4004 } as const;
export type RoomCloseCode = (typeof RoomCloseCode)[keyof typeof RoomCloseCode];

/** A Web Push payload, as the service worker (apps/web/public/sw.js) reads it. */
export type PushMessage =
  | { kind: "invite" | "joined"; room: string; inviteId: string; title: string; body: string }
  | { kind: "streak"; tag: string; url: string; title: string; body: string };

/** GET /api/rooms/:code. `mode`, `raceMs`, `rounds` and `packs` describe the game for an invite's notification. */
export type RoomStatus =
  | { exists: false }
  | ({ exists: true; phase: Phase; players: number; full: boolean } & Pick<Settings, "mode" | "raceMs" | "rounds" | "packs">);

/** A player's Daily record: the account owns it, so every device shows the same streak and totals. */
export type DailyRecord = { played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] };

/** GET and POST /api/me: the player as the app keeps it. */
export type Me = { id: string; name: string; avatar: string; hidden: boolean; reminders: boolean; streak: number; best: number; daily: DailyRecord };

/** How everyone did on one Daily: `byStage[i]` players solved it at guess i + 1 (one entry per stage). */
export type DailyStats = { byStage: number[]; failed: number };

export type DailyAttempt = { guess: string; newlyLocked: number };

/** Today's game as the server keeps it for this account. */
export type DailyGame = {
  done: boolean;
  solved: boolean;
  stage: number;
  locked: number[];
  attempts: DailyAttempt[];
  hint: string | null;
  board: BoardTile[];
  answer?: string;
  /** Only once done, and only if the puzzle has one. */
  about?: string;
  stats?: DailyStats | null;
};

/** GET /api/daily. */
export type DailyPuzzle = {
  day: number;
  date: string;
  today: number;
  pack: string;
  stages: number;
  wordCount: number;
  board: BoardTile[];
  /** Today's game of this account (null: not started). Absent for a guest without an account and on archive days. */
  game?: DailyGame | null;
};

/** POST /api/daily/guess. */
export type DailyGuessResult = {
  done: boolean;
  solved: boolean;
  stage: number;
  newlyLocked: number;
  locked: number[];
  hint: string | null;
  board: BoardTile[];
  answer?: string;
  about?: string;
  stats?: DailyStats | null;
  /** Signed progress to send with the next guess (absent once done). */
  progress?: string | null;
  /** Today's guesses so far, when the server keeps the game for this account. */
  attempts?: DailyAttempt[];
  /** False when the guess wasn't counted (already finished, or made against an older state): the reply is the game as it stands. */
  counted?: boolean;
  /** The account's Daily record, once the game is done (absent for a guest without an account and on archive days). */
  record?: DailyRecord;
};

/** POST /api/solo/next. */
export type SoloPuzzle = { id: string; pack: string; wordCount: number; stages: number; board: BoardTile[]; remaining: number; cycled: boolean };

/** POST /api/solo/guess. */
export type SoloGuessResult = { done: boolean; solved: boolean; stage: number; newlyLocked: number; locked: number[]; hint: string | null; board: BoardTile[]; answer?: string; about?: string; progress?: string | null };

/** POST /api/solo/giveup. */
export type SoloGiveUpResult = { answer: string; about?: string; hint: string; board: BoardTile[] };

/** One player's result on one Daily. `ms`: time to finish, null when unknown. */
export type TodayResult = { guesses: number; solved: boolean; done: boolean; ms: number | null };

/** A row of GET /api/friends: me and each friend, with their result of the Daily asked for. */
export type FriendRow = { id: string; name: string; avatar: string; me: boolean; lastSeen: number; streak: number; best: number; today: TodayResult | null };

/** GET /api/leaderboard. */
export type Leaderboard = {
  day: number;
  total: number;
  top: { rank: number; id: string; name: string; avatar: string; me: boolean; today: TodayResult }[];
  streaks: { rank: number; id: string; name: string; avatar: string; me: boolean; streak: number; best: number }[];
  me: { rank: number; today: TodayResult } | null;
};

/** GET /api/players/:code: what anyone may see of a player. */
export type Profile = { id: string; name: string; avatar: string; streak: number; best: number };

export type SignInProvider = "google";

/** GET /api/account: the providers this player signed in with, and those this site offers. */
export type AccountStatus = { providers: SignInProvider[]; available: SignInProvider[] };

/**
 * GET /api/auth/google/pending: the sign-in waiting for a yes, back from Google. The account it signs into, and how
 * many of this device's guest friends would move into it (its guest games and streak would be discarded).
 */
export type PendingSignIn = { account: { name: string; avatar: string; streak: number }; friends: number };

/** A row of GET /api/invites: an open invite into a live room. */
export type MyInvite = { id: string; room: string; from: { id: string; name: string; avatar: string }; at: number; expiresAt: number };

/** What a piece of feedback is about. */
export const FeedbackKind = { BUG: "bug", IDEA: "idea", OTHER: "other" } as const;
export type FeedbackKind = (typeof FeedbackKind)[keyof typeof FeedbackKind];
export const FEEDBACK_KINDS = Object.values(FeedbackKind);

/** The longest message and contact a player may send (the feedback table checks the same limits). */
export const FEEDBACK_MESSAGE_MAX = 1000;
export const FEEDBACK_CONTACT_MAX = 200;

/**
 * POST /api/feedback. The context is non-personal and filled in by the app: the page path (no query), the app's build,
 * and the room code or Daily date it was sent from. `website` is the form's hidden honeypot field: only bots fill it.
 */
export type FeedbackRequest = {
  kind: FeedbackKind;
  message: string;
  contact?: string;
  page: string;
  appVersion: string;
  roomCode?: string;
  dailyDate?: string;
  website?: string;
};
