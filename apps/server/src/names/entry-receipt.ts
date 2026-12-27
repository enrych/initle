// What a player may report from a game's reveal (Solo, a room): the server signs each entry it answers that could be
// reported, and takes a report only with that receipt back, unchanged, under the game's initials.
import { ENTRY_REPORT_KINDS, type EntryReportKind, readSignedJson, signJson } from "@initle/core";
import { z } from "zod";
import { HttpError } from "../platform/errors";

/** An entry as it may be reported: the initials it was entered under, its text as typed, and which report it takes. */
export type EntryReceipt = { initials: string; text: string; kind: EntryReportKind };

/** What the signature is for (core signJson): no other signed value, a game's token included, passes as a receipt. */
const RECEIPT_PURPOSE = "entry-receipt";
const RECEIPT_NOT_VALID = "That entry can't be reported.";

const SignedReceipt = z.strictObject({
  initials: z.string().regex(/^[A-Z]+$/),
  text: z.string().min(1),
  kind: z.enum(ENTRY_REPORT_KINDS),
}) satisfies z.ZodType<EntryReceipt>;

export const signReceipt = (secret: string, receipt: EntryReceipt): Promise<string> => signJson(secret, receipt, RECEIPT_PURPOSE);

/** The entry `receipt` was signed for under `initials`, or a 400 when it is forged, altered or from other initials. */
export async function readReceipt(secret: string, receipt: string, initials: string): Promise<EntryReceipt> {
  const signed = SignedReceipt.safeParse(await readSignedJson(secret, receipt, RECEIPT_PURPOSE));
  if (!signed.success || signed.data.initials !== initials) throw new HttpError(400, RECEIPT_NOT_VALID);
  return signed.data;
}
