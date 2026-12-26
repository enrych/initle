// The review queue: the entries that may need the owner's ruling, counted per kind, initials and text so the commonest
// sort first. Anonymous: it never learns who typed an entry. Entries that counted are never queued.
import { matchKey } from "@initle/core";
import type { Entry, EntryCheck } from "./entry-check";
import { type EntryReview, saveEntryReview } from "./review-queue-repo";

/** Why an entry is in the queue: what its check made of it, or what a player reported in the reveal. */
export type EntryReviewKind = EntryReview["kind"];

/** A player's report from the reveal: an entry that didn't count and should, or a name that counted and shouldn't. */
export type ReportKind = Extract<EntryReviewKind, "should_count" | "should_not_count">;

/** Queue an entry its check didn't accept, typed at `at`: corrected, with the name offered, or not counted. */
export async function queueCheckedEntry(db: D1Database, entry: Entry, check: Exclude<EntryCheck, { result: "accepted" }>, at: number): Promise<void> {
  const corrected_name_id = check.result === "corrected" ? check.nameId : null;
  await saveEntryReview(db, { kind: check.result, corrected_name_id, ...reviewedTextOf(entry) }, at);
}

/** Queue a player's report of `entry`, made at `at`. */
export async function recordReport(db: D1Database, kind: ReportKind, entry: Entry, at: number): Promise<void> {
  await saveEntryReview(db, { kind, corrected_name_id: null, ...reviewedTextOf(entry) }, at);
}

/** The entry as the queue counts it: capitals and spacing don't make a different text. */
function reviewedTextOf(entry: Entry): Pick<EntryReview, "initials" | "text" | "match_key"> {
  return { initials: entry.initials, text: entry.text.trim().replace(/\s+/g, " ").toLowerCase(), match_key: matchKey(entry.text) };
}
