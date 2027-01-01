// Solo's API. The server keeps nothing of a game: its signed token goes back with every request about it.
import type { EntryResult, NewSoloGame, SoloEndRequest, SoloEntryRequest, SoloGame, SoloReportRequest, SoloReveal, SoloRevealRequest, SoloStartRequest } from "@initle/core/client";
import { callWithBody } from "../../shared/api/http";

export const startSoloGame = (request: SoloStartRequest) => callWithBody<NewSoloGame>("/api/solo/games", "POST", request);

export const endSoloGame = (request: SoloEndRequest) => callWithBody<SoloGame>("/api/solo/endings", "POST", request);

export const checkSoloEntry = (request: SoloEntryRequest) => callWithBody<EntryResult>("/api/solo/entries", "POST", request);

export const loadSoloReveal = (request: SoloRevealRequest) => callWithBody<SoloReveal>("/api/solo/reveal", "POST", request);

export async function reportSoloEntry(request: SoloReportRequest): Promise<void> {
  await callWithBody<{ ok: true }>("/api/solo/reports", "POST", request);
}
