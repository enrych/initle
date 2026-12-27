// What a player may report from a game's reveal, and until when: the server signs each entry it answers that could be
// reported, and takes a report only with that receipt back, unchanged, while the game's reports are open.
import { ENTRY_REPORT_KINDS, type EntryReportKind, HOUR_MS, readSignedJson, signJson } from "@initle/core";
import { z } from "zod";
import { HttpError } from "../platform/errors";
import { recordReport } from "./review-queue";

/** An entry as it may be reported: the initials it was entered under, its text as typed, and which report it takes. */
export type EntryReceipt = { initials: string; text: string; kind: EntryReportKind };

/** A report on an entry of a game of `initials` whose clock ran out at `endsAt`: `receipt` is the entry's, as it was answered. */
export type EntryReport = { receipt: string; initials: string; endsAt: number };

/**
 * How long after a game ends its entries may still be reported: time to read the reveal. A receipt is not used up by
 * a report, so until then one account can add at most the report rate limit's budget a minute to the counts of texts
 * it really entered under initials it was served.
 */
export const REPORT_WINDOW_MS = HOUR_MS;

/** Room for a receipt of the longest entry, each of its characters as 4 bytes of UTF-8. */
export const RECEIPT_MAX_LENGTH = 1024;

/** What the signature is for (core signJson): no other signed value, a Solo game's token included, passes as a receipt. */
const RECEIPT_PURPOSE = "entry-receipt";
const RECEIPT_NOT_VALID = "That entry can't be reported.";

const SignedReceipt = z.strictObject({
  initials: z.string().regex(/^[A-Z]+$/),
  text: z.string().min(1),
  kind: z.enum(ENTRY_REPORT_KINDS),
}) satisfies z.ZodType<EntryReceipt>;

export const signReceipt = (secret: string, receipt: EntryReceipt): Promise<string> => signJson(secret, receipt, RECEIPT_PURPOSE);

/** A 409 while the game's clock runs: a reveal never lists names that could still be typed. */
export function requireGameOver(endsAt: number, now: number): void {
  if (now < endsAt) throw new HttpError(409, "That game is still being played.");
}

/**
 * A report from the reveal, made at `now`, goes to the review queue: the entry its receipt names, under the game's
 * own initials. Refused while the game is played, after REPORT_WINDOW_MS, and for a receipt the server didn't sign
 * for those initials.
 */
export async function reportEntry(db: D1Database, secret: string, report: EntryReport, now: number): Promise<void> {
  requireGameOver(report.endsAt, now);
  if (now >= report.endsAt + REPORT_WINDOW_MS) throw new HttpError(409, "Reports on that game are closed.");
  const receipt = await readReceipt(secret, report.receipt, report.initials);
  await recordReport(db, receipt.kind, { initials: receipt.initials, text: receipt.text }, now);
}

/** The entry `receipt` was signed for under `initials`, or a 400 when it is forged, altered or from other initials. */
async function readReceipt(secret: string, receipt: string, initials: string): Promise<EntryReceipt> {
  const signed = SignedReceipt.safeParse(await readSignedJson(secret, receipt, RECEIPT_PURPOSE));
  if (!signed.success || signed.data.initials !== initials) throw new HttpError(400, RECEIPT_NOT_VALID);
  return signed.data;
}
