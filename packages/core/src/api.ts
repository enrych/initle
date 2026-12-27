// The HTTP API's contract between the Worker and the web app: the headers it reads, its error codes, the room
// socket's close codes, the push messages and the response bodies. Both sides deploy together (one Worker serves the
// app and the API), so a change here changes both in one release.
import type { Avatar } from "./avatar";
import type { RoomPhase } from "./rooms/types";
import type { IndexedName, NameId } from "./rooms/rounds-room";
import type { RoundLengthMs } from "./rooms/settings";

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

/**
 * The role a room socket connects in, named in its URL's query (`?role=stage`): the stage screen (a TV or laptop) is
 * shown the room and holds no seat; any other socket is a player's, which takes a seat by joining.
 */
export const SocketRole = { PLAYER: "player", STAGE: "stage" } as const;
export type SocketRole = (typeof SocketRole)[keyof typeof SocketRole];
export const SOCKET_ROLE_PARAM = "role";

/** A Web Push payload, as the service worker (apps/web/public/sw.js) reads it. */
export type PushMessage =
  | { kind: "invite" | "joined"; room: string; inviteId: string; title: string; body: string }
  | { kind: "streak"; tag: string; url: string; title: string; body: string };

/** GET /api/rooms/:code. Anyone can ask, so it answers only what the app reads before it opens a room. */
export type RoomStatus = { exists: false } | { exists: true; phase: RoomPhase; full: boolean };

/**
 * GET and POST /api/me: the player as the app keeps it. `today`: the number of the player's today's Daily, as the
 * server decides it (their stored zone, a pending one only once its turn has come). `msLeftToday`: how long that date
 * lasts from the answer, so the app asks again then. `streak`: as it stands on `today`. `lastPlayedDay`: the number of
 * the Daily last played, which tells whether today's is still to play; null: none yet. `showPhoto`: the player's
 * choice to show the photo of their sign-in as their avatar; it shows once they have one.
 */
export type Me = {
  id: string;
  name: string;
  avatar: Avatar;
  showPhoto: boolean;
  hidden: boolean;
  reminders: boolean;
  today: number;
  msLeftToday: number;
  streak: number;
  best: number;
  lastPlayedDay: number | null;
};

/**
 * A row of GET /api/friends: me and each friend. `today`: the names they found in the Daily of the viewer's today,
 * once their game is over; null before.
 */
export type FriendRow = { id: string; name: string; avatar: Avatar; me: boolean; lastSeen: number; streak: number; best: number; today: number | null };

/** A finished game of one Daily on the global board: ranked by names found, then who played first. */
export type DailyBoardRow = { rank: number; id: string; name: string; avatar: Avatar; me: boolean; found: number };

/**
 * GET /api/leaderboard: the Daily of the viewer's today (`day`): its best games, how many finished it, and the
 * viewer's own place once they have (null before); and the longest streaks alive.
 */
export type Leaderboard = {
  day: number;
  top: DailyBoardRow[];
  total: number;
  me: { rank: number; found: number } | null;
  streaks: { rank: number; id: string; name: string; avatar: Avatar; me: boolean; streak: number; best: number }[];
};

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

/**
 * What became of an entry, the text a player typed for a game's initials, in the words the server's check uses:
 * - `accepted`: a name that fits, credited to the player now.
 * - `already_found`: a name that fits and the player already has; a thing counts once.
 * - `corrected`: a near-certain misspelling of `name`. Nothing is credited: sending `name` as an entry accepts it.
 * - `not_counted`: no name that fits.
 * - `too_late`: it arrived after the game's time ran out.
 *
 * `receipt`: the entry as the server signed it, opaque to the browser. A report on the entry from the reveal carries
 * it, so only what was entered in the game, under its initials, can be reported.
 */
export type EntryResult =
  | ({ result: "accepted"; receipt: string } & IndexedName)
  | ({ result: "already_found" } & IndexedName)
  | { result: "corrected"; name: string }
  | { result: "not_counted"; receipt: string }
  | { result: "too_late" };

/** What a player is told when an entry couldn't be checked (no answer, or the check failed): sending it again may work. */
export const ENTRY_NOT_CHECKED = "Couldn't check that. Try again.";

/** POST /api/solo/games: a game of the length the player picked. */
export type SoloStartRequest = { durationMs: RoundLengthMs };

/**
 * A Solo game, as POST /api/solo/games answers. `token`: the game as the server signed it, sent back with every
 * request about the game. `startedAt` and `endsAt` are on the server's clock; entries count until `endsAt`.
 */
export type SoloGame = { token: string; initials: string; startedAt: number; endsAt: number };

/** POST /api/solo/entries, answered with an EntryResult. `foundNameIds`: the names the player has found in this game. */
export type SoloEntryRequest = { token: string; text: string; foundNameIds: NameId[] };

/** POST /api/solo/reveal, once the game's time has run out. `foundNameIds`: as for an entry. */
export type SoloRevealRequest = { token: string; foundNameIds: NameId[] };

/** `missed`: the well-known names for the game's initials that the player didn't find, most famous first. */
export type SoloReveal = { missed: IndexedName[] };

/**
 * What a player may say of an entry once their game is over: one they typed should have counted, or a name they were
 * credited shouldn't. An entry's receipt says which it is.
 */
export const EntryReportKind = { SHOULD_COUNT: "should_count", SHOULD_NOT_COUNT: "should_not_count" } as const;
export type EntryReportKind = (typeof EntryReportKind)[keyof typeof EntryReportKind];
export const ENTRY_REPORT_KINDS = Object.values(EntryReportKind);

/** POST /api/solo/reports, from the game's end until its reports close: `receipt` is the entry's, as it was answered. */
export type SoloReportRequest = { token: string; receipt: string };

/** What a name is, as the import classes it. */
export const NAME_KINDS = ["person", "character", "film", "tv series", "song", "album", "book", "video game", "band", "company", "brand", "product", "software", "website", "city", "country", "place", "building", "event", "team", "ship", "award", "other"] as const;
export type NameKind = (typeof NAME_KINDS)[number];

/**
 * GET /api/names/:nameId: what a reveal's details show of a name, opened by a player; each field is null when the
 * index has nothing for it. `year`: the year it is of (born, released, founded), negative before the common era.
 * `country`: ISO 3166-1 alpha-2. `description`: Wikipedia's short description. `otherNames`: the other names it goes
 * by, as written, best known first. `wikidataId`: its Wikidata item's number (Q…), which links to its article.
 */
export type NameDetails = {
  name: string;
  kind: NameKind | null;
  year: number | null;
  country: string | null;
  description: string | null;
  otherNames: string[];
  wikidataId: number;
};

/** A name the player found, with the receipt a "Shouldn't count" report on it carries. */
export type FoundName = IndexedName & { receipt: string };

/**
 * A Daily being played, on the server's clock: entries count until `endsAt`. `found`: the names found so far, oldest
 * first, so a reload or another device picks the game up where it stands.
 */
export type DailyGame = { day: number; initials: string; startedAt: number; endsAt: number; found: FoundName[] };

/**
 * A Daily once it is over: the names found (oldest first), the well-known ones missed (most famous first), and the
 * player's streak and best streak after it.
 */
export type DailyResult = { day: number; initials: string; found: FoundName[]; missed: IndexedName[]; streak: number; best: number };

/**
 * GET /api/daily, and POST /api/daily/games (which starts the game, or answers the one already started): the Daily
 * of the player's today (`day`, the Daily's number) as it stands for them. `not_ready`: no initials are picked for it
 * yet. `playing`: `serverNow` is the server's clock as it answered, for the page's countdown. A game whose time is up
 * stays `playing` until POST /api/daily/results ends it.
 */
export type DailyToday =
  | { status: "not_ready"; day: number }
  | { status: "not_started"; day: number }
  | { status: "playing"; game: DailyGame; serverNow: number }
  | { status: "ended"; result: DailyResult };

/** POST /api/daily/entries, answered with an EntryResult: `day` is the game's, which a game crossing midnight keeps. */
export type DailyEntryRequest = { day: number; text: string };

/** POST /api/daily/results, once the game's time is up: ends it (once) and answers its DailyResult. */
export type DailyResultRequest = { day: number };

/** POST /api/daily/reports, from the game's end until its reports close. */
export type DailyReportRequest = { day: number; receipt: string };
