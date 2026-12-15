import type { BoardTile, PackSummary } from "@initle/core/client";
import { getIdentity } from "./identity";

export class ApiError extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError("You seem to be offline.");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(body.error ?? `Request failed (${res.status})`);
  return body;
}

export type RoomStatus = { exists: boolean; phase?: string; players?: number; full?: boolean };
export type DailyPuzzle = { day: number; date: string; today: number; pack: string; stages: number; wordCount: number; board: BoardTile[] };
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
  stats?: DailyStats | null;
};

export type SoloPuzzle = { id: string; pack: string; wordCount: number; stages: number; board: BoardTile[]; remaining: number; cycled: boolean };
export type SoloGuessResult = { done: boolean; solved: boolean; stage: number; newlyLocked: number; locked: number[]; hint: string | null; board: BoardTile[]; answer?: string };

// Rate limits count per player (or per device for guests), not per IP.
const tokenHeader = () => ({ "x-initle-token": getIdentity().token });

export const api = {
  createRoom: () => call<{ code: string }>("/api/rooms", { method: "POST", headers: tokenHeader() }),
  roomStatus: (code: string) => call<RoomStatus>(`/api/rooms/${encodeURIComponent(code)}`),
  packs: () => call<{ packs: PackSummary[] }>("/api/packs"),
  soloNext: (packs: string[], exclude: string[]) => call<SoloPuzzle>("/api/solo/next", { method: "POST", body: JSON.stringify({ packs, exclude }), headers: tokenHeader() }),
  soloGuess: (body: { id: string; guess: string; locked: number[]; stage: number; reveal?: boolean }) =>
    call<SoloGuessResult>("/api/solo/guess", { method: "POST", body: JSON.stringify(body), headers: tokenHeader() }),
  soloGiveUp: (id: string, locked: number[]) =>
    call<{ answer: string; hint: string; board: BoardTile[] }>("/api/solo/giveup", { method: "POST", body: JSON.stringify({ id, locked }) }),
  daily: (day?: number) => call<DailyPuzzle>(`/api/daily${day ? `?day=${day}` : ""}`),
  dailyGuess: (body: { day: number; guess: string; locked: number[]; stage: number }) =>
    call<DailyGuessResult>("/api/daily/guess", { method: "POST", body: JSON.stringify(body), headers: tokenHeader() }),
};
