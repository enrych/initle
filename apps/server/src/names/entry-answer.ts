// What a player is told of an entry, in every mode that keeps score: the check's outcome, with a receipt where the
// entry may be reported from the reveal.
import { EntryReportKind, type EntryResult, type FindOutcome } from "@initle/core";
import type { Entry, EntryCheck, NamedAnswer } from "./entry-check";
import { type EntryPlace, signReceipt } from "./entry-receipt";

/** Credits an entity named to the player's game: whether it counted now, the game already had it, or it came too late. */
export type CreditAnswer = (named: NamedAnswer) => Promise<FindOutcome>;

export const TOO_LATE: EntryResult = { result: "too_late" };

/**
 * An entity counts once: one the game already has is not credited again, nor can it be reported again. A correction
 * goes out as the label alone. An entity credited may be reported as one that shouldn't count, an entry that didn't
 * count as one that should; either receipt names the text as typed, so a report is on the spelling the player used.
 */
export async function answerEntry(secret: string, entry: Entry & EntryPlace, check: EntryCheck, creditAnswer: CreditAnswer): Promise<EntryResult> {
  if (check.result === "corrected") return { result: "corrected", name: check.name };
  if (check.result === "not_counted") return { result: "not_counted", receipt: await signReceipt(secret, { ...entry, kind: EntryReportKind.SHOULD_COUNT }) };
  const { entityId, label, alias } = check.named;
  const named = { entityId, label, alias };
  const outcome = await creditAnswer(check.named);
  if (outcome === "already-found") return { result: "already_found", ...named };
  if (outcome !== "counted") return TOO_LATE;
  return { result: "accepted", ...named, receipt: await signNamedReceipt(secret, entry, named.entityId) };
}

/** The receipt that reports `text`, entered at `place`, as wrongly credited as `entityId`. */
export const signNamedReceipt = (secret: string, entry: Entry & EntryPlace, entityId: number) =>
  signReceipt(secret, { ...entry, kind: EntryReportKind.SHOULD_NOT_COUNT, entityId });
