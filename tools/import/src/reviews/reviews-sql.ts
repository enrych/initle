// A decision on a player's report, as SQL statements applied all or none: the change to the names data and the
// decision, each statement guarded by the report being undecided, so applied twice it changes nothing the second time.
import { EntryReportKind, matchKey, spellingsOf } from "@initle/core";
import { ENTRY_REVIEW_NOTE_MAX, type EntryReviewDecision, type EntryReviewReason, type SQL, sql } from "@initle/db";
import { type NewEntity, addedAliasSql, isEntityLive, manualEntitySql } from "../entities/manual-entity-sql";
import { recountInitialsSql } from "../initials/recount-sql";
import { statement } from "../sql-literals";

/** A report as the queue holds it. `entity_id`: the entity a should_not_count's entry was credited as. */
export type EntryReview = { id: number; initials: string; entry: string; reason: EntryReviewReason; entity_id: number | null };

/** When the owner decided (ms), and their note on why, if any. */
export type Decided = { at: number; note: string | null };

/** What a should_count is accepted as: the entity it names, and the alias as it should be written. */
export type NewAlias = { entityId: number; alias: string };

/**
 * Accept a report: a should_count becomes a manual alias of `newAlias.entityId` under the report's initials; a
 * should_not_count removes the alias its entry was credited by. Either way the initials are recounted.
 */
export function acceptedSql(review: EntryReview, newAlias: NewAlias | null, decided: Decided): string[] {
  if (review.reason === EntryReportKind.SHOULD_COUNT) {
    const alias = requireNewAlias(review, newAlias);
    // Only as a live entity: as a removed one, nothing changes and the report stays undecided.
    const isAcceptable = isUndecidedAs(review, alias.entityId);
    return [...addedAliasSql({ ...alias, initials: review.initials }, isAcceptable), recountInitialsSql([review.initials]), decisionSql(review, "accepted", decided, isAcceptable)];
  }
  return [removedAliasSql(review, decided.at), recountInitialsSql([review.initials]), decisionSql(review, "accepted", decided, isUndecided(review))];
}

/**
 * Accept a should_count as a new manual entity (entities add's), its label the entry as written and its one alias.
 * Accepted only once the entity is added: as a name that already counts, nothing changes and the report stays undecided.
 */
export function acceptedAsNewEntitySql(review: EntryReview, newEntity: NewEntity, decided: Decided): string[] {
  if (review.reason !== EntryReportKind.SHOULD_COUNT) throw new Error("Only a should_count names an entity to add.");
  requireNewAlias(review, { entityId: newEntity.id, alias: newEntity.label });
  return [...manualEntitySql(newEntity, [isUndecided(review)]), decisionSql(review, "accepted", decided, isUndecidedAs(review, newEntity.id))];
}

/** Reject a report: the names data stays as it is. */
export const rejectedSql = (review: EntryReview, decided: Decided): string[] => [decisionSql(review, "rejected", decided, isUndecided(review))];

/** The --note given, trimmed; null when none was. */
export function decisionNoteOf(text: string | undefined): string | null {
  if (text === undefined) return null;
  const note = text.trim();
  if (note.length === 0 || note.length > ENTRY_REVIEW_NOTE_MAX) throw new Error(`--note: 1 to ${ENTRY_REVIEW_NOTE_MAX} characters.`);
  return note;
}

const isUndecided = (review: EntryReview) => sql`EXISTS (SELECT 1 FROM entry_reviews WHERE id = ${review.id} AND decision IS NULL)`;
/** Undecided, and the entity it would be accepted as is live. */
const isUndecidedAs = (review: EntryReview, entityId: number) => sql`${isUndecided(review)} AND ${isEntityLive(entityId)}`;
const initialsIdOf = (review: EntryReview) => sql`(SELECT id FROM initials WHERE initials = ${review.initials})`;

function requireNewAlias(review: EntryReview, newAlias: NewAlias | null): NewAlias {
  if (newAlias === null) throw new Error(`Name the entity "${review.entry}" should count as: --entity <entities.id>.`);
  if (matchKey(newAlias.alias) !== matchKey(review.entry)) throw new Error(`"${newAlias.alias}" isn't the entry "${review.entry}" written another way.`);
  if (!spellingsOf(newAlias.alias).some((spelling) => spelling.initials === review.initials)) throw new Error(`"${newAlias.alias}" doesn't fit ${review.initials}.`);
  return newAlias;
}

function removedAliasSql(review: EntryReview, at: number): string {
  return statement(
    sql`UPDATE entity_aliases SET deleted_at = ${at}
      WHERE entity_id = ${review.entity_id} AND initials_id = ${initialsIdOf(review)} AND match_key = ${matchKey(review.entry)}
        AND deleted_at IS NULL AND ${isUndecided(review)}`,
  );
}

const decisionSql = (review: EntryReview, decision: EntryReviewDecision, { at, note }: Decided, isAcceptable: SQL) =>
  statement(sql`UPDATE entry_reviews SET decision = ${decision}, reviewed_at = ${at}, decision_note = ${note} WHERE id = ${review.id} AND ${isAcceptable}`);
