import type { DailyGuessResult, DailyPuzzle, PackSummary, RoomStatus, SoloGiveUpResult, SoloGuessResult, SoloPuzzle } from "@initle/core/client";
import { call, callWithBody, request, withQuery } from "./http";
import { rememberDailyRecord } from "../player/player";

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
    callWithBody<SoloGiveUpResult>("/api/solo/giveup", "POST", { id, progress }),
  daily: (day?: number) => call<DailyPuzzle>(withQuery("/api/daily", { day })),
  dailyGuess: (body: { day: number; guess: string; progress: string | null; made: number }) => callWithBody<DailyGuessResult>("/api/daily/guess", "POST", body).then(keepDailyRecord),
};

function keepDailyRecord(result: DailyGuessResult): DailyGuessResult {
  if (result.record) rememberDailyRecord(result.record);
  return result;
}
