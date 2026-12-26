// The HTTP API's contract between the Worker and the web app: the headers it reads, its error codes, the room
// socket's close codes, the push messages and the response bodies. Both sides deploy together (one Worker serves the
// app and the API), so a change here changes both in one release.
import type { Avatar } from "./avatar";
import type { RoomPhase } from "./room/types";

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

/** GET /api/rooms/:code. */
export type RoomStatus = { exists: false } | { exists: true; phase: RoomPhase; players: number; full: boolean };

/**
 * GET and POST /api/me: the player as the app keeps it. `streak`: as it stands on the player's own today.
 * `lastPlayedDay`: the number of the Daily last played, which tells whether today's is still to play; null: none yet.
 * `showPhoto`: the player's choice to show the photo of their sign-in as their avatar; it shows once they have one.
 */
export type Me = { id: string; name: string; avatar: Avatar; showPhoto: boolean; hidden: boolean; reminders: boolean; streak: number; best: number; lastPlayedDay: number | null };

/** A row of GET /api/friends: me and each friend. */
export type FriendRow = { id: string; name: string; avatar: Avatar; me: boolean; lastSeen: number; streak: number; best: number };

/** GET /api/leaderboard: the longest streaks alive. */
export type Leaderboard = { streaks: { rank: number; id: string; name: string; avatar: Avatar; me: boolean; streak: number; best: number }[] };

/** GET /api/players/:code: what anyone may see of a player. */
export type Profile = { id: string; name: string; avatar: Avatar; streak: number; best: number };

export type SignInProvider = "google";

/** GET /api/account: the providers this player signed in with, and those this site offers. */
export type AccountStatus = { providers: SignInProvider[]; available: SignInProvider[] };

/**
 * GET /api/auth/google/pending: the sign-in waiting for a yes, back from Google. The account it signs into, and how
 * many of this device's guest friends would move into it (its guest games and streak would be discarded).
 */
export type PendingSignIn = { account: { name: string; avatar: Avatar; streak: number }; friends: number };

/** A row of GET /api/invites: an open invite into a live room. */
export type MyInvite = { id: string; room: string; from: { id: string; name: string; avatar: Avatar }; at: number; expiresAt: number };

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
