// The Daily's API. The server keeps the player's game: a reload or another device picks it up from there.
import type { DailyEntryRequest, DailyReportRequest, DailyResult, DailyResultRequest, DailyToday, EntryResult } from "@initle/core/client";
import { call, callWithBody } from "../../shared/api/http";

export const loadDailyToday = () => call<DailyToday>("/api/daily");

/** Starts the Daily of this player's today, or answers the game already started or ended. */
export const startDailyGame = () => call<DailyToday>("/api/daily/games", { method: "POST" });

export const checkDailyEntry = (request: DailyEntryRequest) => callWithBody<EntryResult>("/api/daily/entries", "POST", request);

export const finishDailyGame = (day: number) => callWithBody<DailyResult>("/api/daily/results", "POST", { day } satisfies DailyResultRequest);

export async function reportDailyEntry(request: DailyReportRequest): Promise<void> {
  await callWithBody<{ ok: true }>("/api/daily/reports", "POST", request);
}
