// What a player is told of an entry, in every mode that keeps score: the check's outcome, with a receipt where the
// entry may be reported from the reveal.
import { EntryReportKind, type EntryResult, type FindOutcome, type IndexedName } from "@initle/core";
import type { Entry, EntryCheck } from "./entry-check";
import { type EntryPlace, signReceipt } from "./entry-receipt";

/** Credits a name found to the player's game: whether it counted now, the game already had it, or it came too late. */
export type CreditFind = (found: IndexedName) => Promise<FindOutcome>;

export const TOO_LATE: EntryResult = { result: "too_late" };

/**
 * A thing counts once: a name the game already has is not credited again, nor can it be reported again. A correction
 * goes out as the name alone. A name found may be reported as one that shouldn't count, an entry that didn't count
 * as one that should; either receipt names the text as typed, so a report is on the spelling the player used.
 */
export async function answerEntry(secret: string, entry: Entry & EntryPlace, check: EntryCheck, creditFind: CreditFind): Promise<EntryResult> {
  const signFor = (kind: EntryReportKind) => signReceipt(secret, { ...entry, kind });
  if (check.result === "corrected") return { result: "corrected", name: check.name };
  if (check.result === "not_counted") return { result: "not_counted", receipt: await signFor(EntryReportKind.SHOULD_COUNT) };
  const found = { nameId: check.nameId, name: check.name, spelling: check.spelling };
  const outcome = await creditFind(found);
  if (outcome === "already-found") return { result: "already_found", ...found };
  if (outcome !== "counted") return TOO_LATE;
  return { result: "accepted", ...found, receipt: await signFor(EntryReportKind.SHOULD_NOT_COUNT) };
}
