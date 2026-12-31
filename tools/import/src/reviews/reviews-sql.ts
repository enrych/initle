// A decision on a player's report, as SQL for wrangler: the change to the names data and the decision in one file,
// each statement guarded by the report being undecided, so a file applied twice changes nothing the second time.
import { EntryReportKind, matchKey, spellingsOf } from "@initle/core";
import { type EntryReviewDecision, type EntryReviewReason, EntitySource, type SQL, sql } from "@initle/db";
import { statement } from "../sql-literals";

/** A report as the queue holds it. `entity_id`: the entity a should_not_count's entry was credited as. */
export type EntryReview = { id: number; initials: string; entry: string; reason: EntryReviewReason; entity_id: number | null };

/** What a should_count is accepted as: the entity it names, and the alias as it should be written. */
export type NewAlias = { entityId: number; alias: string };

/**
 * Accept a report: a should_count becomes a manual alias of `newAlias.entityId` under the report's initials; a
 * should_not_count removes the alias its entry was credited by.
 */
export function acceptedSql(review: EntryReview, newAlias: NewAlias | null, at: number): string[] {
  if (review.reason === EntryReportKind.SHOULD_COUNT) {
    const alias = requireNewAlias(review, newAlias);
    // Only as a live entity: as a removed one, nothing changes and the report stays undecided.
    const isAcceptable = sql`${isUndecided(review)} AND EXISTS (SELECT 1 FROM live_entities WHERE id = ${alias.entityId})`;
    return [...addedAliasSql(review, alias, isAcceptable), decisionSql(review, "accepted", at, isAcceptable)];
  }
  return [removedAliasSql(review, at), decisionSql(review, "accepted", at, isUndecided(review))];
}

/** Reject a report: the names data stays as it is. */
export const rejectedSql = (review: EntryReview, at: number): string[] => [decisionSql(review, "rejected", at, isUndecided(review))];

const isUndecided = (review: EntryReview) => sql`EXISTS (SELECT 1 FROM entry_reviews WHERE id = ${review.id} AND decision IS NULL)`;
const initialsIdOf = (review: EntryReview) => sql`(SELECT id FROM initials WHERE initials = ${review.initials})`;

function requireNewAlias(review: EntryReview, newAlias: NewAlias | null): NewAlias {
  if (newAlias === null) throw new Error(`Name the entity "${review.entry}" should count as: --entity <entities.id>.`);
  if (matchKey(newAlias.alias) !== matchKey(review.entry)) throw new Error(`"${newAlias.alias}" isn't the entry "${review.entry}" written another way.`);
  if (!spellingsOf(newAlias.alias).some((spelling) => spelling.initials === review.initials)) throw new Error(`"${newAlias.alias}" doesn't fit ${review.initials}.`);
  return newAlias;
}

/**
 * The alias, under the report's initials: a set no alias had before is added to initials first. An alias the import
 * had and later removed comes back as the owner's, so the next import, which removes only its own, leaves it.
 */
function addedAliasSql(review: EntryReview, { entityId, alias }: NewAlias, isAcceptable: SQL): string[] {
  const initialsRow = statement(sql`INSERT INTO initials (initials) SELECT ${review.initials} WHERE ${isAcceptable} ON CONFLICT (initials) DO NOTHING`);
  const aliasRow = statement(
    sql`INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source)
      SELECT ${entityId}, ${alias}, ${initialsIdOf(review)}, ${matchKey(alias)}, ${EntitySource.MANUAL} WHERE ${isAcceptable}
      ON CONFLICT (entity_id, initials_id, match_key) DO UPDATE SET alias = excluded.alias, source = excluded.source, deleted_at = NULL`,
  );
  return [initialsRow, aliasRow];
}

function removedAliasSql(review: EntryReview, at: number): string {
  return statement(
    sql`UPDATE entity_aliases SET deleted_at = ${at}
      WHERE entity_id = ${review.entity_id} AND initials_id = ${initialsIdOf(review)} AND match_key = ${matchKey(review.entry)}
        AND deleted_at IS NULL AND ${isUndecided(review)}`,
  );
}

const decisionSql = (review: EntryReview, decision: EntryReviewDecision, at: number, isAcceptable: SQL) =>
  statement(sql`UPDATE entry_reviews SET decision = ${decision}, reviewed_at = ${at} WHERE id = ${review.id} AND ${isAcceptable}`);
