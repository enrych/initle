import { z } from "zod";
import { CONFIG, REACTIONS, SPEEDS, TIMER_LIMITS, isAvatar } from "./config";
import { RACE } from "./race/rules";
import { parseJson } from "./json";
import type { ErrorCode, GameEvent, View } from "./types";

/** Built-in pack ids only: short lowercase words. */
export const PackIdSchema = z.string().regex(/^[a-z]{2,16}$/);

/** Classic used to be called "party": old clients and saved rooms may still say so. */
export const normalizeMode = (mode: string | undefined): "classic" | "race" => (mode === "race" ? "race" : "classic");

/** Seat ids are short random strings the server makes; option ids are "o" and a number. */
const SEAT_ID_MAX = 64;
const OPTION_ID_MAX = 8;
/** Device tokens: 32 hex characters today; older ones were shorter. */
const TOKEN_MIN = 8;
const TOKEN_MAX = 64;

const timerSchema = (limits: readonly [min: number, max: number]) => z.number().int().min(limits[0]).max(limits[1]).optional();

const raceLengthSchema = z.number().refine((ms) => RACE.DURATIONS.includes(ms), "not an offered race length");

export const ClientMessage = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("join"),
    token: z.string().min(TOKEN_MIN).max(TOKEN_MAX),
    // Names are cleaned and cut to NAME_MAX by the reducer; this only bounds what is read.
    name: z.string().trim().min(1).max(CONFIG.NAME_MAX * 2),
    avatar: z.string().refine(isAvatar, "not one of our avatars"),
  }),
  z.strictObject({
    type: z.literal("settings"),
    packs: z.array(PackIdSchema).min(1).max(CONFIG.MAX_PACKS).optional(),
    rounds: z.number().int().min(CONFIG.ROUNDS_MIN).max(CONFIG.ROUNDS_MAX).optional(),
    crack: z.boolean().optional(),
    fake: z.boolean().optional(),
    family: z.boolean().optional(),
    speed: z.enum(SPEEDS).optional(),
    timers: z
      .strictObject({
        stageMs: timerSchema(TIMER_LIMITS.stageMs),
        writeMs: timerSchema(TIMER_LIMITS.writeMs),
        voteMs: timerSchema(TIMER_LIMITS.voteMs),
      })
      .optional(),
    mode: z.enum(["classic", "race", "party"]).transform(normalizeMode).optional(),
    raceMs: raceLengthSchema.optional(),
  }),
  z.strictObject({ type: z.literal("pause") }),
  z.strictObject({ type: z.literal("resume") }),
  z.strictObject({ type: z.literal("next") }),
  z.strictObject({ type: z.literal("end") }),
  z.strictObject({ type: z.literal("host"), target: z.string().min(1).max(SEAT_ID_MAX) }),
  z.strictObject({ type: z.literal("start") }),
  z.strictObject({ type: z.literal("guess"), text: z.string().trim().min(1).max(CONFIG.GUESS_MAX) }),
  z.strictObject({ type: z.literal("fake"), text: z.string().trim().min(1).max(CONFIG.GUESS_MAX) }),
  z.strictObject({ type: z.literal("vote"), option: z.string().max(OPTION_ID_MAX) }),
  z.strictObject({ type: z.literal("react"), emoji: z.enum(REACTIONS) }),
  z.strictObject({ type: z.literal("hide"), target: z.string().max(OPTION_ID_MAX) }),
  z.strictObject({ type: z.literal("skip") }),
  z.strictObject({ type: z.literal("kick"), target: z.string().min(1).max(SEAT_ID_MAX) }),
  z.strictObject({ type: z.literal("again") }),
  z.strictObject({
    type: z.literal("race"),
    index: z.number().int().min(0),
    guess: z.string().trim().max(CONFIG.GUESS_MAX).optional(),
    reveal: z.boolean().optional(),
    skip: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("ping"), t: z.number() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type ServerMessage =
  | { type: "view"; view: View }
  | { type: "event"; event: GameEvent }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "pong"; t: number; serverNow: number };

export function parseClientMessage(raw: string): ClientMessage | null {
  const r = ClientMessage.safeParse(parseJson(raw));
  return r.success ? r.data : null;
}

/** `region`: the pack's category (packs.category), which groups the picker (see PACK_REGIONS). */
export type PackSummary = { id: string; name: string; count: number; description?: string; region?: string };

/** Puzzle ids are "<pack>-<number>". */
const PUZZLE_ID_MAX = 40;
/** A signed progress token: a few dozen bytes of JSON and a MAC, base64url. */
const PROGRESS_TOKEN_MAX = 600;

const ProgressToken = z.string().max(PROGRESS_TOKEN_MAX).nullish();

export const DailyGuessBody = z.strictObject({
  day: z.number().int().min(1),
  guess: z.string().trim().min(1).max(CONFIG.GUESS_MAX),
  /** Signed progress from the last guess (see progress.ts). Missing: a fresh start. */
  progress: ProgressToken,
  /**
   * How many guesses the client had made when it sent this one. When it no longer matches the account's game
   * (a double tap, a re-sent request, a guess from another device in between), the guess isn't counted and the
   * reply is the game as it stands.
   */
  made: z.number().int().min(0).max(CONFIG.STAGES).optional(),
  /** Sent by clients from before signed progress. Ignored: the server only trusts `progress`. */
  locked: z.unknown().optional(),
  stage: z.unknown().optional(),
});
export type DailyGuessBody = z.infer<typeof DailyGuessBody>;

export const SoloNextBody = z.strictObject({
  packs: z.array(PackIdSchema).min(1).max(CONFIG.MAX_PACKS),
});
export type SoloNextBody = z.infer<typeof SoloNextBody>;

export const SoloGuessBody = z.strictObject({
  id: z.string().min(1).max(PUZZLE_ID_MAX),
  /** Empty with reveal=true: skip ahead one stage without guessing. */
  guess: z.string().trim().max(CONFIG.GUESS_MAX),
  reveal: z.boolean().optional(),
  progress: ProgressToken,
  locked: z.unknown().optional(),
  stage: z.unknown().optional(),
});
export type SoloGuessBody = z.infer<typeof SoloGuessBody>;

export const SoloGiveUpBody = z.strictObject({ id: z.string().min(1).max(PUZZLE_ID_MAX), progress: ProgressToken, locked: z.unknown().optional() });

