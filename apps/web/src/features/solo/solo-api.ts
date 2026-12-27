// Solo's API. The server keeps nothing of a game: its signed token goes back with every request about it.
import type { EntryResult, RoundLengthMs, SoloEntryRequest, SoloGame, SoloReportRequest, SoloReveal, SoloRevealRequest, SoloStartRequest } from "@initle/core/client";
import { callWithBody } from "../../shared/api/http";

export const startSoloGame = (durationMs: RoundLengthMs) => callWithBody<SoloGame>("/api/solo/games", "POST", { durationMs } satisfies SoloStartRequest);

export const checkSoloEntry = (request: SoloEntryRequest) => callWithBody<EntryResult>("/api/solo/entries", "POST", request);

export const loadSoloReveal = (request: SoloRevealRequest) => callWithBody<SoloReveal>("/api/solo/reveal", "POST", request);

export async function reportSoloEntry(request: SoloReportRequest): Promise<void> {
  await callWithBody<{ ok: true }>("/api/solo/reports", "POST", request);
}
