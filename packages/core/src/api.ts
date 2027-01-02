// The HTTP API's contract between the Worker and the web app: the headers it reads, its error codes, the room
// socket's close codes, the push messages and the response bodies. Both sides deploy together (one Worker serves the
// app and the API), so a change here changes both in one release.
import type { RoomPhase } from "./rooms/types";
import type { NamedEntity, EntityId, RetiredStuckHint } from "./rooms/rounds-room";
import type { DifficultyLevel } from "./names/levels";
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
 * GET and POST /api/me: the player as the app keeps it. `photoUrl`: their avatar's photo (avatar.ts). `today`: the
 * number of the player's today's Daily, in the zone the server stored for them. `msLeftToday`: how long that date
 * lasts from the answer, so the app asks again then. `streak`: as it stands on `today`. `lastDailyDay`: the number of
 * the Daily last played, which tells whether today's is still to play; null: none yet.
 */
export type Me = {
  id: string;
  name: string;
  photoUrl: string | null;
  today: number;
  msLeftToday: number;
  streak: number;
  best: number;
  lastDailyDay: number | null;
};

/** POST /api/me: the name the player picked. */
export type ProfileRequest = { name: string };

/**
 * A row of GET /api/friends: me and each friend. `score`: their score in the Daily of the viewer's today, once their
 * game is over; null before.
 */
export type FriendRow = { id: string; name: string; photoUrl: string | null; me: boolean; lastSeen: number; streak: number; best: number; score: number | null };

/**
 * A finished game of one Daily on the global board: ranked by score (how many entities it named), then who played
 * first.
 */
export type DailyBoardRow = { rank: number; id: string; name: string; photoUrl: string | null; me: boolean; score: number };

/**
 * GET /api/leaderboard: the Daily of the viewer's today (`day`): its best games, how many finished it, and the
 * viewer's own place once they have (null before); and the longest streaks alive.
 */
export type Leaderboard = {
  day: number;
  top: DailyBoardRow[];
  total: number;
  me: { rank: number; score: number } | null;
  streaks: { rank: number; id: string; name: string; photoUrl: string | null; me: boolean; streak: number; best: number }[];
};

/** GET /api/players/:code: what anyone may see of a player. */
export type Profile = { id: string; name: string; photoUrl: string | null; streak: number; best: number };

export type SignInProvider = "google";

/** GET /api/account: the providers this player signed in with, and those this site offers. */
export type AccountStatus = { providers: SignInProvider[]; available: SignInProvider[] };

/**
 * GET /api/auth/google/pending: the sign-in waiting for a yes, back from Google. The account it signs into, and how
 * many of this device's guest friends would move into it (its guest games and streak would be discarded).
 */
export type PendingSignIn = { account: { name: string; photoUrl: string | null; streak: number }; friends: number };

/** A row of GET /api/invites: an open invite into a live room. It lasts as long as the room. */
export type MyInvite = { id: string; room: string; from: { id: string; name: string; photoUrl: string | null }; at: number };

/** What a piece of feedback is about. */
export const FeedbackKind = { BUG: "bug", IDEA: "idea", OTHER: "other" } as const;
export type FeedbackKind = (typeof FeedbackKind)[keyof typeof FeedbackKind];
export const FEEDBACK_KINDS = Object.values(FeedbackKind);

/** The longest message and contact a player may send. */
export const FEEDBACK_MESSAGE_MAX = 1000;
export const FEEDBACK_CONTACT_MAX = 200;
/** What the player is told when their feedback didn't reach us: the form keeps their text so they can send it again. */
export const FEEDBACK_NOT_SENT = "Couldn't send that. Try again.";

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
  | ({ result: "accepted"; receipt: string } & NamedEntity)
  | ({ result: "already_found" } & NamedEntity)
  | { result: "corrected"; name: string }
  | { result: "not_counted"; receipt: string }
  | { result: "too_late" };

/** What a player is told while no initials are playable: no game can start (the names data isn't imported, say). */
export const NO_INITIALS_YET = "Initle has no initials to play yet. Try again in a little while.";

/** What a player is told when the levels picked have too few initials left to deal the game. */
export const TOO_FEW_AT_LEVELS = "Not enough initials at the levels picked. Pick another level.";

/** What a player is told when an entry couldn't be checked (no answer, or the check failed): sending it again may work. */
export const ENTRY_NOT_CHECKED = "Couldn't check that. Try again.";

/**
 * POST /api/solo/games, answered with a NewSoloGame: a game of the length the player picked, on initials of the levels
 * they picked.
 */
export type SoloStartRequest = { durationMs: RoundLengthMs; levels: DifficultyLevel[] };

/**
 * A Solo game, as POST /api/solo/games answers. `token`: the game as the server signed it, sent back with every
 * request about the game. `startedAt` and `endsAt` are on the server's clock; entries count until `endsAt`.
 */
export type SoloGame = { token: string; initials: string; startedAt: number; endsAt: number };

/** A Solo game as POST /api/solo/games starts it: with when its stuck hint is due (StuckHint). */
export type NewSoloGame = SoloGame & { stuckHintShownWithMsLeft: number } & RetiredStuckHint;

/**
 * POST /api/solo/endings: the player ends the game early. Answered with the game ended at the request (a SoloGame
 * whose `endsAt` is then, or as it was if its time had already run out): its token then opens the reveal and reports.
 */
export type SoloEndRequest = { token: string };

/** POST /api/solo/entries, answered with an EntryResult. `foundEntityIds`: the names the player has found in this game. */
export type SoloEntryRequest = { token: string; text: string; foundEntityIds: EntityId[] };

/** POST /api/solo/reveal, once the game's time has run out. `foundEntityIds`: as for an entry. */
export type SoloRevealRequest = { token: string; foundEntityIds: EntityId[] };

/** `missed`: the well-known names for the game's initials that the player didn't find, most famous first. */
export type SoloReveal = { missed: NamedEntity[] };

/**
 * What a player may say of an entry once their game is over: one they typed should have counted, or a name they were
 * credited shouldn't. An entry's receipt says which it is.
 */
export const EntryReportKind = { SHOULD_COUNT: "should_count", SHOULD_NOT_COUNT: "should_not_count" } as const;
export type EntryReportKind = (typeof EntryReportKind)[keyof typeof EntryReportKind];
export const ENTRY_REPORT_KINDS = Object.values(EntryReportKind);

/** POST /api/solo/reports, from the game's end until its reports close: `receipt` is the entry's, as it was answered. */
export type SoloReportRequest = { token: string; receipt: string };

/**
 * GET /api/entities/:entityId: what a reveal's details show of an entity, opened by a player. `entityClass`: our own
 * broad group ("person", "film"). `description`: Wikipedia's short description, null when it has none. `otherAliases`:
 * the first few other ways it may be typed, as written, in the order they were added; `moreOtherAliases`: how many
 * other ways it has past those. `wikidataId`: its Wikidata item's number (Q…), which links to its article; null for
 * one added by hand.
 */
export type EntityDetails = {
  label: string;
  entityClass: string;
  description: string | null;
  otherAliases: string[];
  moreOtherAliases: number;
  wikidataId: number | null;
};

/** An entity the player named, with the receipt a "Shouldn't count" report on it carries. */
export type FoundEntity = NamedEntity & { receipt: string };

/**
 * A Daily being played, on the server's clock: entries count until `endsAt`. `found`: the names found so far, oldest
 * first, so a reload or another device picks the game up where it stands.
 */
export type DailyGame = { day: number; initials: string; startedAt: number; endsAt: number; found: FoundEntity[]; stuckHintShownWithMsLeft: number } & RetiredStuckHint;

/** A name other players found in a Daily: `foundBy`, how many of them. Never who. */
export type FoundByOthers = NamedEntity & { foundBy: number };

/**
 * A Daily once it is over: the names found (oldest first), the names other players found that this one didn't (most
 * found first, by the alias most of them typed), the well-known ones missed besides (most famous first), and the
 * player's streak and best streak after it. `othersFound` and `missed` together list at most 10 names, none twice.
 */
export type DailyResult = { day: number; initials: string; found: FoundEntity[]; othersFound: FoundByOthers[]; missed: NamedEntity[]; streak: number; best: number };

/**
 * GET /api/daily, and POST /api/daily/games (which starts the game, or answers the one already started): the Daily
 * of the player's today (`day`, the Daily's number) as it stands for them. `not_ready`: it has no initials, and none
 * can be drawn yet. `not_started`: `seconds` is how long a game started now would last (the owner may change it; a
 * game keeps the length it started with, which its `endsAt` carries). `playing`: until the game's time is up on the server's clock; `serverNow` is that clock as it
 * answered, for the page's countdown. `ended`: from then on. GET /api/daily/games/:day answers the player's game of
 * that Daily (`playing` or `ended`; 404 when never started), as one that crossed midnight is no longer today's.
 */
export type DailyToday =
  | { status: "not_ready"; day: number }
  | { status: "not_started"; day: number; seconds: number }
  | { status: "playing"; game: DailyGame; serverNow: number }
  | { status: "ended"; result: DailyResult };

/** POST /api/daily/entries, answered with an EntryResult: `day` is the game's, which a game crossing midnight keeps. */
export type DailyEntryRequest = { day: number; text: string };

/** POST /api/daily/reports, from the game's end until its reports close. */
export type DailyReportRequest = { day: number; receipt: string };

/** What became of the card on the Daily's reveal that asks to turn reminders on: POST /api/reminder-card, for analytics. */
export const ReminderCardEvent = { SHOWN: "shown", TURNED_ON: "turned_on", NOT_NOW: "not_now" } as const;
export type ReminderCardEvent = (typeof ReminderCardEvent)[keyof typeof ReminderCardEvent];
export type ReminderCardRequest = { event: ReminderCardEvent };
