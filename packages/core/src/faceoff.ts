// Face-offs: two friends race through the same endless list of puzzles for a fixed total time.
// Most solved wins. The server owns the clock and the answers; this file is the shared rulebook.
import { CONFIG } from "./config";
import { mulberry32, shuffle } from "./random";
import type { BoardTile, Item } from "./types";

export const FACEOFF = {
  DURATIONS: [60_000, 120_000, 180_000] as readonly number[],
  DEFAULT_DURATION: 120_000,
  /** How long the challenger waits for an answer before being offered "Play now". */
  INVITE_MS: 20_000,
  /** Both players see 3-2-1 before a live race. */
  COUNTDOWN_MS: 3_000,
  /** Guesses sent this long after time's up still count (network lag). */
  GRACE_MS: 2_000,
  /** Unfinished face-offs close after a week. */
  EXPIRE_MS: 7 * 24 * 60 * 60 * 1000,
  /** The challenger's waiting screen refreshes its heartbeat at least this often. */
  WAIT_TTL_MS: 15_000,
} as const;

/** Points for a solve at a stage: earlier is worth more, like Party mode. */
export const faceoffPoints = (stage: number) => CONFIG.STAGE_POINTS[stage] ?? 100;

/**
 * The puzzle at `index` in a face-off. The pool is put in a fixed order first, so both players get the
 * same sequence however the packs were loaded. Endless: each pass over the pool is shuffled anew.
 */
export function faceoffItem(pool: readonly Item[], seed: number, index: number): Item {
  const sorted = [...pool].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const n = sorted.length;
  const pass = Math.floor(index / n);
  return shuffle(sorted, mulberry32((seed + pass * 0x9e3779b1) >>> 0))[index % n]!;
}

export type FaceoffScore = { solved: number; points: number };

/** Most solved wins; then more points (solving with fewer guesses); otherwise a draw. */
export function faceoffWinner(a: FaceoffScore, b: FaceoffScore): "a" | "b" | "draw" {
  if (a.solved !== b.solved) return a.solved > b.solved ? "a" : "b";
  if (a.points !== b.points) return a.points > b.points ? "a" : "b";
  return "draw";
}

// ---------- Shapes shared by the server and the web app ----------

export type FaceoffPlayer = { id: string; name: string; avatar: string };
/** A player's run as everyone may see it. `endsAt` is when their time is up. */
export type FaceoffRun = { startedAt: number; endsAt: number; solved: number; points: number; guesses: number };
export type FaceoffStatus = "open" | "declined" | "done" | "expired";
export type FaceoffSummary = {
  id: string;
  challenger: FaceoffPlayer;
  opponent: FaceoffPlayer;
  packs: string[];
  packNames: string[];
  durationMs: number;
  status: FaceoffStatus;
  live: boolean;
  createdAt: number;
  /** Keyed by player id. */
  runs: Record<string, FaceoffRun>;
  /** Set once done: the winner's id, or "draw". */
  winner: string | null;
};
/** What the player sees of their current puzzle. The answer never leaves the server before it's over. */
export type FaceoffPuzzle = { index: number; pack: string; wordCount: number; board: BoardTile[]; stage: number; hint: string | null };
export type FaceoffTurn = {
  /** The puzzle to play now (a new one after a solve, a skip or the last guess). */
  puzzle: FaceoffPuzzle;
  /** Set when the last puzzle just ended. */
  ended?: { answer: string; solved: boolean; points: number };
  /** How the guess went on a puzzle that goes on. */
  newlyLocked: number;
  run: FaceoffRun;
};

/** Pushed over the hub socket. */
export type HubMessage =
  | { type: "ready"; playerId: string }
  | { type: "invite"; faceoff: FaceoffSummary }
  | { type: "live"; id: string; startAt: number }
  | { type: "score"; id: string; player: string; solved: number; points: number }
  | { type: "declined"; id: string; by: string }
  | { type: "done"; id: string }
  | { type: "pong"; serverNow: number };
