// The review queue: players' reports from a reveal, one row per report and counted, so the most reported sort first.
// Anonymous: it never learns who reported. The owner decides each one (tools/import, reviews).
import { EntryReportKind } from "@initle/core";
import { ENTRY_REVIEW_REPORT_KEY, entryReviews, sql } from "@initle/db";
import { database } from "@initle/db/d1";
import type { EntryReceipt } from "./entry-receipt";

/** Count the report `receipt` makes once more: a new row, or one more occurrence of the same report. */
export async function recordReport(db: D1Database, receipt: EntryReceipt): Promise<void> {
  const entityId = receipt.kind === EntryReportKind.SHOULD_NOT_COUNT ? receipt.entityId : null;
  await database(db).run(
    sql`INSERT INTO ${entryReviews} (initials, entry, reason, entity_id, occurrences) VALUES (${receipt.initials}, ${reviewedTextOf(receipt.text)}, ${receipt.kind}, ${entityId}, 1)
        ON CONFLICT ${ENTRY_REVIEW_REPORT_KEY} DO UPDATE SET occurrences = occurrences + 1`,
  );
}

/**
 * The entry as the queue counts it: spacing and English capitals don't make a different text. Only A to Z are
 * lowercased: other capitals can grow when lowercased ("İ" becomes two characters), past the length the queue takes.
 */
const reviewedTextOf = (text: string) => text.trim().replace(/\s+/g, " ").replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase());
