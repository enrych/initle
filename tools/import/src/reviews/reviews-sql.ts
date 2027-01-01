// A decision on a player's report, as SQL for wrangler: the change to the names data and the decision in one file,
// each statement guarded by the report being undecided, so a file applied twice changes nothing the second time.
import { EntryReportKind, matchKey, spellingsOf } from "@initle/core";
import { ENTRY_REVIEW_NOTE_MAX, type EntryReviewDecision, type EntryReviewReason, EntitySource, type SQL, sql } from "@initle/db";
import { ENTITY_CLASSES, type EntityClass } from "../names/entity-classes";
import { statement } from "../sql-literals";

/** A report as the queue holds it. `entity_id`: the entity a should_not_count's entry was credited as. */
export type EntryReview = { id: number; initials: string; entry: string; reason: EntryReviewReason; entity_id: number | null };

/** When the owner decided (ms), and their note on why, if any. */
export type Decided = { at: number; note: string | null };

/** What a should_count is accepted as: the entity it names, and the alias as it should be written. */
export type NewAlias = { entityId: number; alias: string };

/**
 * An entity a should_count is accepted as, added by hand: the import left it out or never had it. `id`: the next free
 * entities.id.
 */
export type NewEntity = { id: number; label: string; entityClass: EntityClass; description: string | null };

/**
 * Accept a report: a should_count becomes a manual alias of `newAlias.entityId` under the report's initials; a
 * should_not_count removes the alias its entry was credited by.
 */
export function acceptedSql(review: EntryReview, newAlias: NewAlias | null, decided: Decided): string[] {
  if (review.reason === EntryReportKind.SHOULD_COUNT) {
    const alias = requireNewAlias(review, newAlias);
    // Only as a live entity: as a removed one, nothing changes and the report stays undecided.
    const isAcceptable = sql`${isUndecided(review)} AND EXISTS (SELECT 1 FROM live_entities WHERE id = ${alias.entityId})`;
    return [...addedAliasSql(review, alias, isAcceptable), decisionSql(review, "accepted", decided, isAcceptable)];
  }
  return [removedAliasSql(review, decided.at), decisionSql(review, "accepted", decided, isUndecided(review))];
}

/**
 * Accept a should_count as a new entity of source 'manual', its label the entry as written and its one alias. An id
 * taken since it was read fails the whole file, so the alias never lands on another entity.
 */
export function acceptedAsNewEntitySql(review: EntryReview, newEntity: NewEntity, decided: Decided): string[] {
  if (review.reason !== EntryReportKind.SHOULD_COUNT) throw new Error("Only a should_count names an entity to add.");
  return [addedEntitySql(review, newEntity), ...acceptedSql(review, { entityId: newEntity.id, alias: newEntity.label }, decided)];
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

/** The --class given, as an entity class. */
export function entityClassOf(text: string | undefined): EntityClass {
  const entityClass = ENTITY_CLASSES.find((name) => name === text);
  if (entityClass === undefined) throw new Error(`--class: one of ${ENTITY_CLASSES.join(", ")}.`);
  return entityClass;
}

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

function addedEntitySql(review: EntryReview, { id, label, entityClass, description }: NewEntity): string {
  return statement(
    sql`INSERT INTO entities (id, source, label, description, class_id)
      SELECT ${id}, ${EntitySource.MANUAL}, ${label}, ${description}, (SELECT id FROM entity_classes WHERE name = ${entityClass}) WHERE ${isUndecided(review)}`,
  );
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
