import type { BoardTile, PackSummary } from "@initle/core/client";
import { call, callWithBody, request, withQuery } from "./http";
import { rememberDailyRecord } from "./player";
import type { DailyRecord } from "./streak";

export type RoomStatus = { exists: boolean; phase?: string; players?: number; full?: boolean };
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
export type DailyStats = { s0: number; s1: number; s2: number; s3: number; s4: number; failed: number };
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

export type SoloPuzzle = { id: string; pack: string; wordCount: number; stages: number; board: BoardTile[]; remaining: number; cycled: boolean };
export type SoloGuessResult = { done: boolean; solved: boolean; stage: number; newlyLocked: number; locked: number[]; hint: string | null; board: BoardTile[]; answer?: string; about?: string; progress?: string | null };

/** Creates a room owned by this player, inviting these friends (friend codes) when given. Rooms are limited per account. */
export const postRoom = <T>(body: { invite: string[] } | undefined) => call<T>("/api/rooms", { method: "POST", body: body && JSON.stringify(body) });

export const api = {
  createRoom: () => postRoom<{ code: string }>(undefined),
  roomStatus: (code: string) => request<RoomStatus>(`/api/rooms/${encodeURIComponent(code)}`),
  packs: () => request<{ packs: PackSummary[] }>("/api/packs"),
  // The server keeps which puzzles this player has had, per pack.
  soloNext: (packs: string[]) => callWithBody<SoloPuzzle>("/api/solo/next", "POST", { packs }),
  soloGuess: (body: { id: string; guess: string; progress: string | null; reveal?: boolean }) => callWithBody<SoloGuessResult>("/api/solo/guess", "POST", body),
  soloGiveUp: (id: string, progress: string | null) =>
    callWithBody<{ answer: string; about?: string; hint: string; board: BoardTile[] }>("/api/solo/giveup", "POST", { id, progress }),
  daily: (day?: number) => call<DailyPuzzle>(withQuery("/api/daily", { day })),
  dailyGuess: (body: { day: number; guess: string; progress: string | null; made: number }) => callWithBody<DailyGuessResult>("/api/daily/guess", "POST", body).then(keepDailyRecord),
};

function keepDailyRecord(result: DailyGuessResult): DailyGuessResult {
  if (result.record) rememberDailyRecord(result.record);
  return result;
}
