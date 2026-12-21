import { HOUR_MS } from "./time";
import type { Phase } from "./types";

export const CONFIG = {
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 10,
  ROUND_OPTIONS: [5, 8, 12] as const,
  ROUNDS_MIN: 3,
  ROUNDS_MAX: 20,
  DEFAULT_ROUNDS: 8,
  MAX_PACKS: 6,
  INTRO_MS: 3_500,
  STAGES: 5,
  REVEAL_MS: 8_000,
  FAKE_REVEAL_MS: 12_000,
  SCOREBOARD_MS: 6_000,
  STAGE_POINTS: [500, 400, 300, 200, 100] as const,
  FIRST_BONUS: 50,
  LOCKED_WORD_POINTS: 20,
  FOUND_REAL_POINTS: 300,
  FOOLED_POINTS: 150,
  FINAL_MULTIPLIER: 2,
  GUESS_LIMIT: 3,
  GUESS_WINDOW_MS: 5_000,
  REACT_MIN_MS: 600,
  NAME_MAX: 16,
  GUESS_MAX: 120,
  PHRASE_MAX: 60,
  PHRASE_MIN_WORDS: 2,
  PHRASE_MAX_WORDS: 8,
} as const;

/** A room invite counts as open (and holds a place) for 5 minutes; expiry is computed, never stored. */
export const INVITE_TTL_MS = 300_000;

export const ROOM_CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"; // no vowels: codes never spell words
/** Length of newly generated room codes. Moving to 5 letters is a one-line change here: 4- and 5-letter codes are already accepted everywhere. */
export const ROOM_CODE_LENGTH = 4;
/** Accepted lengths when validating or joining: both 4 and 5 now, so old and new rooms coexist across the switch. */
export const ROOM_CODE_MIN_LENGTH = Math.min(4, ROOM_CODE_LENGTH);
export const ROOM_CODE_MAX_LENGTH = Math.max(5, ROOM_CODE_LENGTH);
export const ROOM_CODE_RE = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_MIN_LENGTH},${ROOM_CODE_MAX_LENGTH}}$`);

/** A player's friend code: no I, O, 0 or 1, which read alike (the players table's check spells the same rule). */
export const FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** New codes are short until players fill much of that space, then one longer; both stay valid. */
export const FRIEND_CODE_SHORT_LENGTH = 6;
export const FRIEND_CODE_LONG_LENGTH = 7;
export const FRIEND_CODE_RE = new RegExp(`^[${FRIEND_CODE_ALPHABET}]{${FRIEND_CODE_SHORT_LENGTH},${FRIEND_CODE_LONG_LENGTH}}$`);

/** How long a room with nobody connected keeps its code: a game paused mid-way 6 h, a lobby or finished room 1 h. */
export const IDLE_TTL_PAUSED_MS = 6 * HOUR_MS;
export const IDLE_TTL_DONE_MS = HOUR_MS;
export function idleTtlMs(phase: Phase): number {
  return phase === "lobby" || phase === "final" ? IDLE_TTL_DONE_MS : IDLE_TTL_PAUSED_MS;
}
export const AVATARS = ["🦊", "🐼", "🐸", "🦉", "🐙", "🦄", "🐯", "🐧", "🐨", "🦖", "🐝", "🦩", "🐳", "🦁", "🐢", "🐵"] as const;
export const isAvatar = (value: string): boolean => (AVATARS as readonly string[]).includes(value);
export const REACTIONS = ["😂", "🔥", "🤯", "👏", "😭", "🤔"] as const;

/** Classic: shared rounds, each Crack it or Fake it. Race: everyone plays the same endless puzzle list against one clock. */
export const GAME_MODES = ["classic", "race"] as const;
export type GameMode = (typeof GAME_MODES)[number];

/**
 * Phase lengths the host can tune. Reveal, intro and scoreboard stay fixed (the host can tap Next); writing fakes is
 * never timed (it ends when everyone has written).
 */
export type Timers = { stageMs: number; voteMs: number };
/** "untimed": reveals and voting wait for the host's Next instead of a timer. */
export const SPEEDS = ["relaxed", "normal", "fast", "custom", "untimed"] as const;
export type Speed = (typeof SPEEDS)[number];

export const SPEED_PRESETS: Record<"relaxed" | "normal" | "fast", Timers> = {
  relaxed: { stageMs: 16_000, voteMs: 40_000 },
  normal: { stageMs: 11_000, voteMs: 30_000 },
  fast: { stageMs: 7_000, voteMs: 20_000 },
};

/** Allowed range per timer, in ms, for custom speeds. */
export const TIMER_LIMITS: Record<keyof Timers, [min: number, max: number]> = {
  stageMs: [5_000, 30_000],
  voteMs: [10_000, 90_000],
};

export function clampTimers(t: Partial<Timers>, base: Timers): Timers {
  const out = { ...base };
  for (const key of Object.keys(TIMER_LIMITS) as (keyof Timers)[]) {
    const v = t[key];
    if (typeof v !== "number" || !Number.isFinite(v)) continue;
    const [lo, hi] = TIMER_LIMITS[key];
    out[key] = Math.round(Math.min(hi, Math.max(lo, v)) / 1000) * 1000;
  }
  return out;
}

/**
 * Built-in packs are grouped by where their puzzles come from, then by kind (movies, songs...).
 * Order here is the order shown in pickers.
 */
export const PACK_REGIONS = [
  { id: "general", name: "General", emoji: "🌍" },
  { id: "hollywood", name: "Hollywood & English", emoji: "🎬" },
  { id: "india", name: "India", emoji: "🇮🇳" },
  { id: "world", name: "World", emoji: "🌐" },
] as const;
export type PackRegionId = (typeof PACK_REGIONS)[number]["id"];
