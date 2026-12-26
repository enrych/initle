// The room socket's messages. What a client sends is checked against a strict schema: an unknown type or field is
// refused.
import { z } from "zod";
import { CONFIG, isAvatar } from "../config";
import { parseJson } from "../json";
import type { ErrorCode } from "../room/types";
import type { RoundsEvent } from "./room";
import { ROUND_COUNT, ROUND_LENGTHS_MS, type RoundsSettings } from "./settings";
import type { RoundsView } from "./view";

/** Seat ids are short random strings the server makes. */
const SEAT_ID_MAX = 64;
/** Device tokens: 32 hex characters today; older ones were shorter. */
const TOKEN_MIN = 8;
const TOKEN_MAX = 64;

const SeatId = z.string().min(1).max(SEAT_ID_MAX);

/** The host's settings message on the room socket: either setting, or both. */
export const RoundsSettingsMessage = z.strictObject({
  type: z.literal("settings"),
  roundCount: z.number().int().min(ROUND_COUNT.MIN).max(ROUND_COUNT.MAX).optional(),
  roundMs: z.literal(ROUND_LENGTHS_MS).optional(),
}) satisfies z.ZodType<{ type: "settings" } & Partial<RoundsSettings>>;
export type RoundsSettingsMessage = z.infer<typeof RoundsSettingsMessage>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("join"),
    token: z.string().min(TOKEN_MIN).max(TOKEN_MAX),
    // Names are cleaned and cut to NAME_MAX by the reducer; this only bounds what is read.
    name: z.string().trim().min(1).max(CONFIG.NAME_MAX * 2),
    avatar: z.string().refine(isAvatar, "not one of our avatars"),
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
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type ServerMessage =
  | { type: "view"; view: RoundsView }
  | { type: "event"; event: RoundsEvent }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "pong"; t: number; serverNow: number };

export function parseClientMessage(raw: string): ClientMessage | null {
  const parsed = ClientMessage.safeParse(parseJson(raw));
  return parsed.success ? parsed.data : null;
}
