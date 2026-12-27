// What a player is told of an entry, in every mode that keeps score: the check's outcome, with a receipt where the
// entry may be reported from the reveal.
import { EntryReportKind, type EntryResult, type NameId } from "@initle/core";
import type { Entry, EntryCheck } from "./entry-check";
import { type EntryPlace, signReceipt } from "./entry-receipt";

/** Credits a name found to the player's game; false when the game already has it. */
export type CreditFind = (nameId: NameId) => Promise<boolean>;

/**
 * A thing counts once: a name the game already has is not credited again, nor can it be reported again. A correction
 * goes out as the name alone. A name found may be reported as one that shouldn't count, an entry that didn't count
 * as one that should.
 */
export async function answerEntry(secret: string, entry: Entry & EntryPlace, check: EntryCheck, creditFind: CreditFind): Promise<EntryResult> {
  const signFor = (kind: EntryReportKind) => signReceipt(secret, { ...entry, kind });
  if (check.result === "corrected") return { result: "corrected", name: check.name };
  if (check.result === "not_counted") return { result: "not_counted", receipt: await signFor(EntryReportKind.SHOULD_COUNT) };
  if (!(await creditFind(check.nameId))) return { result: "already_found", nameId: check.nameId, name: check.name };
  return { ...check, receipt: await signFor(EntryReportKind.SHOULD_NOT_COUNT) };
}
