import { z } from "zod";
import { CONFIG, REACTIONS } from "./config";
import type { ErrorCode, GameEvent, View } from "./types";

/** Built-in pack ids only (custom packs were removed on 2026-12-06). */
export const PackIdSchema = z.string().regex(/^[a-z]{2,16}$/);

/** Classic was called "party" before 2026-12-19: old clients and saved rooms may still say so. */
export const normalizeMode = (mode: string | undefined): "classic" | "race" => (mode === "race" ? "race" : "classic");

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("join"),
    token: z.string().min(8).max(64),
    name: z.string().trim().min(1).max(CONFIG.NAME_MAX * 2),
    avatar: z.string().min(1).max(16),
  }),
  z.object({
    type: z.literal("settings"),
    packs: z.array(PackIdSchema).min(1).max(CONFIG.MAX_PACKS).optional(),
    rounds: z.number().int().min(1).max(50).optional(),
    crack: z.boolean().optional(),
    fake: z.boolean().optional(),
    family: z.boolean().optional(),
    speed: z.enum(["relaxed", "normal", "fast", "custom", "untimed"]).optional(),
    timers: z
      .object({
        stageMs: z.number().int().optional(),
        writeMs: z.number().int().optional(),
        voteMs: z.number().int().optional(),
      })
      .optional(),
    mode: z.enum(["classic", "race", "party"]).transform(normalizeMode).optional(),
    raceMs: z.number().int().optional(),
  }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("resume") }),
  z.object({ type: z.literal("next") }),
  z.object({ type: z.literal("end") }),
  z.object({ type: z.literal("host"), target: z.string().min(1).max(64) }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("guess"), text: z.string().trim().min(1).max(CONFIG.GUESS_MAX) }),
  z.object({ type: z.literal("fake"), text: z.string().trim().min(1).max(CONFIG.GUESS_MAX) }),
  z.object({ type: z.literal("vote"), option: z.string().max(8) }),
  z.object({ type: z.literal("react"), emoji: z.enum(REACTIONS) }),
  z.object({ type: z.literal("hide"), target: z.string().max(8) }),
  z.object({ type: z.literal("skip") }),
  z.object({ type: z.literal("kick"), target: z.string().min(1).max(64) }),
  z.object({ type: z.literal("again") }),
  z.object({
    type: z.literal("race"),
    index: z.number().int().min(0),
    guess: z.string().trim().max(CONFIG.GUESS_MAX).optional(),
    reveal: z.boolean().optional(),
    skip: z.boolean().optional(),
  }),
  z.object({ type: z.literal("ping"), t: z.number() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

export type ServerMessage =
  | { type: "view"; view: View }
  | { type: "event"; event: GameEvent }
  | { type: "error"; code: ErrorCode; message: string }
  | { type: "pong"; t: number; serverNow: number };

export function parseClientMessage(raw: string): ClientMessage | null {
  try {
    const r = ClientMessage.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

// ---------- HTTP API shapes ----------


/** `region`: the pack's category (packs.category), which groups the picker (see PACK_REGIONS). */
export type PackSummary = { id: string; name: string; count: number; description?: string; region?: string };

const ProgressToken = z.string().max(600).nullish();

export const DailyGuessBody = z.object({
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

// ---------- Solo (endless) ----------

/** Older clients also send `exclude` (the ids they'd seen): ignored, the server keeps Solo progress now (#103). */
export const SoloNextBody = z.object({
  packs: z.array(PackIdSchema).min(1).max(CONFIG.MAX_PACKS),
});
export type SoloNextBody = z.infer<typeof SoloNextBody>;

export const SoloGuessBody = z.object({
  id: z.string().min(1).max(40),
  /** Empty with reveal=true: skip ahead one stage without guessing. */
  guess: z.string().trim().max(CONFIG.GUESS_MAX),
  reveal: z.boolean().optional(),
  progress: ProgressToken,
  locked: z.unknown().optional(),
  stage: z.unknown().optional(),
});
export type SoloGuessBody = z.infer<typeof SoloGuessBody>;

export const SoloGiveUpBody = z.object({ id: z.string().min(1).max(40), progress: ProgressToken, locked: z.unknown().optional() });

