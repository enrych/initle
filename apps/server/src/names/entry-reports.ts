// Until when a player may report from a game's reveal: a report is taken only with an entry's receipt
// (entry-receipt.ts) back, unchanged, while the game's reports are open. The one rule, in every mode: reports open when
// the game's entries stop counting and close when its reveal does. The Daily's and Solo's reveal is a page the player
// keeps, so theirs close REPORT_WINDOW_MS after the game; a room's reveal is a phase of the room, so its reports close
// when the room moves on (rooms/room.ts queueReport).
import { HOUR_MS } from "@initle/core";
import { HttpError } from "../platform/errors";
import { type EntryPlace, readReceipt } from "./entry-receipt";
import { recordReport } from "./review-queue";

/** A report on an entry made at `place`, a game whose clock ran out at `endsAt`: `receipt` is the entry's, as it was answered. */
export type EntryReport = { receipt: string; place: EntryPlace; endsAt: number };

/**
 * How long after a game ends its entries may still be reported: time to read the reveal. A receipt is not used up by
 * a report, so until then one account can add at most the report rate limit's budget a minute to the counts of texts
 * it really entered under initials it was served.
 */
export const REPORT_WINDOW_MS = HOUR_MS;

/** A 409 while the game's clock runs: a reveal never lists names that could still be typed. */
export function requireGameOver(endsAt: number, now: number): void {
  if (now < endsAt) throw new HttpError(409, "That game is still being played.");
}

/**
 * A report from the reveal, made at `now`, goes to the review queue: the entry its receipt names, made in the
 * report's game. Refused while the game is played, after REPORT_WINDOW_MS, and for a receipt the server didn't sign
 * for that game and its initials.
 */
export async function reportEntry(db: D1Database, secret: string, report: EntryReport, now: number): Promise<void> {
  requireGameOver(report.endsAt, now);
  if (now >= report.endsAt + REPORT_WINDOW_MS) throw new HttpError(409, "Reports on that game are closed.");
  const receipt = await readReceipt(secret, report.receipt, report.place);
  await recordReport(db, receipt.kind, { initials: receipt.initials, text: receipt.text }, now);
}
