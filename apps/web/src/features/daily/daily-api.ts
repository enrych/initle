// The Daily's API. The server keeps the player's game: a reload or another device picks it up from there.
import { type DailyEntryRequest, type DailyReportRequest, type DailyToday, type EntryResult, SECOND_MS } from "@initle/core/client";
import { call, callWithBody } from "../../shared/api/http";

export const loadDailyToday = () => call<DailyToday>("/api/daily");

/** How long today's Daily lasts for this player: null once it is over (its result doesn't say) or not drawn yet. */
export async function loadDailySeconds(): Promise<number | null> {
  const today = await loadDailyToday();
  if (today.status === "not_started") return today.seconds;
  if (today.status === "playing") return (today.game.endsAt - today.game.startedAt) / SECOND_MS;
  return null;
}

/** Starts the Daily of this player's today, or answers the game already started or ended. */
export const startDailyGame = () => call<DailyToday>("/api/daily/games", { method: "POST" });

export const checkDailyEntry = (request: DailyEntryRequest) => callWithBody<EntryResult>("/api/daily/entries", "POST", request);

/** Asked again this long after the server's clock says the game ends, so its answer is surely `ended`. */
const AFTER_END_MS = 250;
/** A page whose clock ran ahead asks again; a server that still says `playing` after this many is an error. */
const END_ATTEMPTS = 3;

/** The game of `day` once it is over on the server's clock: while it is still being played, asks again once it ends. */
export async function loadEndedDailyGame(day: number): Promise<DailyToday> {
  for (let attempt = 1; ; attempt++) {
    const game = await call<DailyToday>(`/api/daily/games/${day}`);
    if (game.status !== "playing" || attempt === END_ATTEMPTS) return game;
    await new Promise((resolve) => setTimeout(resolve, game.game.endsAt - game.serverNow + AFTER_END_MS));
  }
}

export async function reportDailyEntry(request: DailyReportRequest): Promise<void> {
  await callWithBody<{ ok: true }>("/api/daily/reports", "POST", request);
}
