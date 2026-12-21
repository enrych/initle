import type { BoardTile, PackSummary } from "@initle/core/client";
import { apiFetch } from "./bookmark";
import { getIdentity } from "./identity";

export class ApiError extends Error {}

/** JSON request to the API: an ApiError when offline or on an error status (with the server's message). */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await apiFetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError("You seem to be offline.");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`);
  return body;
}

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
  /** "About this" (#92): only once done, and only if the puzzle has one. */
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
};

export type SoloPuzzle = { id: string; pack: string; wordCount: number; stages: number; board: BoardTile[]; remaining: number; cycled: boolean };
export type SoloGuessResult = { done: boolean; solved: boolean; stage: number; newlyLocked: number; locked: number[]; hint: string | null; board: BoardTile[]; answer?: string; about?: string; progress?: string | null };

export const api = {
  // With the token: room creation is limited per account (#20), not per network.
  createRoom: () => request<{ code: string }>("/api/rooms", { method: "POST", headers: { "x-initle-token": getIdentity().token } }),
  roomStatus: (code: string) => request<RoomStatus>(`/api/rooms/${encodeURIComponent(code)}`),
  packs: () => request<{ packs: PackSummary[] }>("/api/packs"),
  // The server keeps which puzzles this player has had, per pack (#103).
  soloNext: (packs: string[]) =>
    request<SoloPuzzle>("/api/solo/next", { method: "POST", body: JSON.stringify({ packs }), headers: { "x-initle-token": getIdentity().token } }),
  soloGuess: (body: { id: string; guess: string; progress: string | null; reveal?: boolean }) =>
    request<SoloGuessResult>("/api/solo/guess", { method: "POST", body: JSON.stringify(body), headers: { "x-initle-token": getIdentity().token } }),
  soloGiveUp: (id: string, progress: string | null) =>
    request<{ answer: string; about?: string; hint: string; board: BoardTile[] }>("/api/solo/giveup", { method: "POST", body: JSON.stringify({ id, progress }), headers: { "x-initle-token": getIdentity().token } }),
  daily: (day?: number) => request<DailyPuzzle>(`/api/daily${day ? `?day=${day}` : ""}`, { headers: { "x-initle-token": getIdentity().token } }),
  dailyGuess: (body: { day: number; guess: string; progress: string | null; made: number }) =>
    request<DailyGuessResult>("/api/daily/guess", { method: "POST", body: JSON.stringify(body), headers: { "x-initle-token": getIdentity().token } }),
};
