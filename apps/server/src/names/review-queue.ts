// The review queue: the entries that may need the owner's ruling, counted per kind, initials and text so the commonest
// sort first. Anonymous: it never learns who typed an entry. Entries that counted are never queued.
import { matchKey } from "@initle/core";
import type { EntryCheck } from "./entry-check";
import { type EntryReview, saveEntryReview } from "./review-queue-repo";

/** What a player typed for a round's initials. */
export type Entry = { initials: string; text: string };

/** A player's report from the reveal: an entry that didn't count and should, or a name that counted and shouldn't. */
export type ReportKind = Extract<EntryReview["kind"], "should_count" | "should_not_count">;

/** Queue what `check` made of `entry`, typed at `at`: a correction or an entry that wasn't counted. */
export async function recordCheckedEntry(db: D1Database, entry: Entry, check: EntryCheck, at: number): Promise<void> {
  if (check.result === "accepted") return;
  const outcome: Pick<EntryReview, "kind" | "corrected_name_id"> =
    check.result === "correction" ? { kind: "corrected", corrected_name_id: check.nameId } : { kind: "not_counted", corrected_name_id: null };
  await saveEntryReview(db, { ...outcome, ...reviewedTextOf(entry) }, at);
}

/** Queue a player's report of `entry`, made at `at`. */
export async function recordReport(db: D1Database, kind: ReportKind, entry: Entry, at: number): Promise<void> {
  await saveEntryReview(db, { kind, corrected_name_id: null, ...reviewedTextOf(entry) }, at);
}

/** The entry as the queue counts it: capitals and spacing don't make a different text. */
function reviewedTextOf(entry: Entry): Pick<EntryReview, "initials" | "text" | "match_key"> {
  return { initials: entry.initials, text: entry.text.trim().replace(/\s+/g, " ").toLowerCase(), match_key: matchKey(entry.text) };
}
