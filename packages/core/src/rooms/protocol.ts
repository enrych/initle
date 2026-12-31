// The room socket's messages. What a client sends is checked against a strict schema: an unknown type or field is
// refused.
import { z } from "zod";
import type { EntryResult } from "../api";
import { CONFIG } from "../config";
import { parseJson } from "../json";
import { EntryReceiptText, EntryText } from "../names/entry";
import { LettersInput } from "../names/letters-input";
import { ErrorCode, type KickedEvent } from "./types";
import { ROUND_COUNT, ROUND_LENGTHS_MS, type RoundsSettings } from "./settings";
import type { RoundsView } from "./view";

/** Seat ids are short random strings the server makes. */
const SEAT_ID_MAX = 64;
/** Players' tokens: a signed one (a JWT) is about 140 characters; one a device made itself is 32 hex, older ones shorter. */
const TOKEN_MIN = 8;
const TOKEN_MAX = 256;

const SeatId = z.string().min(1).max(SEAT_ID_MAX);

/** The host's settings message on the room socket: any of the settings, alone or together. */
export const RoundsSettingsMessage = z.strictObject({
  type: z.literal("settings"),
  roundCount: z.number().int().min(ROUND_COUNT.MIN).max(ROUND_COUNT.MAX).optional(),
  roundMs: z.literal(ROUND_LENGTHS_MS).optional(),
  letters: LettersInput.optional(),
}) satisfies z.ZodType<{ type: "settings" } & Partial<RoundsSettings>>;
export type RoundsSettingsMessage = z.infer<typeof RoundsSettingsMessage>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("join"),
    token: z.string().min(TOKEN_MIN).max(TOKEN_MAX),
    // Names are cleaned and cut to NAME_MAX by the reducer; this only bounds what is read.
    name: z.string().trim().min(1).max(CONFIG.NAME_MAX * 2),
  }),
  RoundsSettingsMessage,
  z.strictObject({ type: z.literal("pause") }),
  z.strictObject({ type: z.literal("resume") }),
  z.strictObject({ type: z.literal("next") }),
  z.strictObject({ type: z.literal("end") }),
  z.strictObject({ type: z.literal("host"), target: SeatId }),
  z.strictObject({ type: z.literal("kick"), target: SeatId }),
  z.strictObject({ type: z.literal("again") }),
  z.strictObject({ type: z.literal("ping"), t: z.number() }),
  z.strictObject({ type: z.literal("start") }),
  /** `entryId`: the sender's own number for the entry, echoed in its reply. */
  z.strictObject({ type: z.literal("entry"), entryId: z.number().int().nonnegative(), text: EntryText }),
  /**
   * From the reveal: the receipt of one of the player's entries of the round, as its reply carried it. `requestId`: the
   * sender's own number for the report, echoed in its reply.
   */
  z.strictObject({ type: z.literal("report"), requestId: z.number().int().nonnegative(), receipt: EntryReceiptText }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

/** Why the room didn't take a report. */
export const ReportRefusalCode = {
  /** The receipt is forged, altered, or from another round or room. */
  INVALID_RECEIPT: "INVALID_RECEIPT",
  /** Reports are taken only during the round's reveal. */
  OUT_OF_WINDOW: "OUT_OF_WINDOW",
  /** Over the player's or the room's budget of entries and reports. */
  RATE_LIMITED: ErrorCode.RATE_LIMITED,
  MAINTENANCE: "MAINTENANCE",
  /** The room couldn't read or queue it just now: sending it again may work. */
  TRY_AGAIN: ErrorCode.TRY_AGAIN,
} as const;
export type ReportRefusalCode = (typeof ReportRefusalCode)[keyof typeof ReportRefusalCode];

export type ServerMessage =
  | { type: "view"; view: RoundsView }
  /** Told to everyone. A find's result is not an event: it is the typist's `entry-result`. */
  | { type: "event"; event: KickedEvent }
  | { type: "error"; code: ErrorCode; message: string }
  /** To the typist only: what became of their entry `entryId`. */
  | { type: "entry-result"; entryId: number; result: EntryResult }
  /** To the typist only: entry `entryId` wasn't checked (too fast, or the check failed). Sending it again may work. */
  | { type: "entry-refused"; entryId: number; code: ErrorCode; message: string }
  /** To the reporter only: report `requestId` is in the review queue. */
  | { type: "report-accepted"; requestId: number }
  /** To the reporter only: report `requestId` was not taken. */
  | { type: "report-refused"; requestId: number; code: ReportRefusalCode; message: string }
  | { type: "pong"; t: number; serverNow: number };

export function parseClientMessage(raw: string): ClientMessage | null {
  const parsed = ClientMessage.safeParse(parseJson(raw));
  return parsed.success ? parsed.data : null;
}
