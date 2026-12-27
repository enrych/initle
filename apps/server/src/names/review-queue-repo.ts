import { type ENTRY_REVIEW_KINDS, ONE_OFF_ENTRY_REVIEW, entryReviews, nameRulings, sql } from "@initle/db";
import { database } from "@initle/db/d1";

/** An entry as the queue keeps it, with the match key a ruling of it would have. */
export type EntryReview = {
  kind: (typeof ENTRY_REVIEW_KINDS)[number];
  initials: string;
  text: string;
  match_key: string;
  corrected_name_id: number | null;
};

/**
 * Count `review` once more, seen at `at`: a new row, or one more on the row of the same kind, initials and text.
 * An entry the owner has ruled on is left out: the queue holds only what still needs a ruling.
 */
export async function saveEntryReview(db: D1Database, review: EntryReview, at: number): Promise<void> {
  const isRuledOn = sql`EXISTS (SELECT 1 FROM ${nameRulings} WHERE ${nameRulings.initials} = ${review.initials} AND ${nameRulings.match_key} = ${review.match_key})`;
  await database(db).run(
    sql`INSERT INTO ${entryReviews} (kind, initials, text, corrected_name_id, count, first_at, last_at)
        SELECT ${review.kind}, ${review.initials}, ${review.text}, ${review.corrected_name_id}, 1, ${at}, ${at} WHERE NOT ${isRuledOn}
        ON CONFLICT (kind, initials, text) DO UPDATE SET count = count + 1, last_at = excluded.last_at, corrected_name_id = excluded.corrected_name_id`,
  );
}

/** Delete the entries typed once, before `before`: at most `limit`, the oldest first. Returns how many went. */
export async function deleteOneOffsTypedBefore(db: D1Database, before: number, limit: number): Promise<number> {
  // The index is named: without it the planner reads the whole queue to find its oldest one-offs.
  const oldest = sql`SELECT kind, initials, text FROM ${entryReviews} INDEXED BY entry_reviews_one_offs WHERE ${ONE_OFF_ENTRY_REVIEW} AND last_at < ${before} ORDER BY last_at LIMIT ${limit}`;
  const deleted = await database(db).run(sql`DELETE FROM ${entryReviews} WHERE (kind, initials, text) IN (${oldest})`);
  return deleted.meta.changes;
}
