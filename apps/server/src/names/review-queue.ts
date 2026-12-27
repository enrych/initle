// The review queue: the entries that may need the owner's ruling, counted per kind, initials and text so the commonest
// sort first. Anonymous: it never learns who typed an entry. Entries that counted are never queued.
import { DAY_MS, matchKey } from "@initle/core";
import type { Entry, UnacceptedCheck } from "./entry-check";
import { type EntryReview, deleteOneOffsTypedBefore, saveEntryReview } from "./review-queue-repo";

/** Why an entry is in the queue: what its check made of it, or what a player reported in the reveal. */
export type EntryReviewKind = EntryReview["kind"];

/** A player's report from the reveal: an entry that didn't count and should, or a name that counted and shouldn't. */
export type ReportKind = Extract<EntryReviewKind, "should_count" | "should_not_count">;

/**
 * Days an entry typed once stays in the queue. What players keep typing is typed again within a month and stays;
 * what nobody types again is a typo of one evening, and nothing the owner will rule on.
 */
export const REVIEW_ONE_OFF_DAYS = 30;
/**
 * The most entries one hourly run removes: 12,000 a day, about twice what 1,000 daily players queue for the first
 * time in a day, and little enough that a backlog is cleared over days without one run writing much.
 */
export const REVIEW_PRUNED_PER_RUN = 500;

/** Queue an entry its check didn't accept, typed at `at`: corrected, with the name offered, or not counted. */
export async function queueCheckedEntry(db: D1Database, entry: Entry, check: UnacceptedCheck, at: number): Promise<void> {
  const corrected_name_id = check.result === "corrected" ? check.nameId : null;
  await saveEntryReview(db, { kind: check.result, corrected_name_id, ...reviewedTextOf(entry) }, at);
}

/** Queue a player's report of `entry`, made at `at`. */
export async function recordReport(db: D1Database, kind: ReportKind, entry: Entry, at: number): Promise<void> {
  await saveEntryReview(db, { kind, corrected_name_id: null, ...reviewedTextOf(entry) }, at);
}

/**
 * The entry as the queue counts it: spacing and English capitals don't make a different text. Only A to Z are
 * lowercased: other capitals can grow when lowercased ("İ" becomes two characters), past the length the queue takes.
 */
function reviewedTextOf(entry: Entry): Pick<EntryReview, "initials" | "text" | "match_key"> {
  const text = entry.text.trim().replace(/\s+/g, " ").replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase());
  return { initials: entry.initials, text, match_key: matchKey(entry.text) };
}

/**
 * The hourly job's step: remove the entries typed once and not for REVIEW_ONE_OFF_DAYS, the oldest first, at most
 * REVIEW_PRUNED_PER_RUN. Entries typed more than once and reports are kept. Returns how many were removed.
 */
export async function pruneReviewQueue(db: D1Database, now: number): Promise<number> {
  return deleteOneOffsTypedBefore(db, now - REVIEW_ONE_OFF_DAYS * DAY_MS, REVIEW_PRUNED_PER_RUN);
}
