// An entity added by hand (source 'manual') and the owner's aliases, as SQL statements a caller applies all or none.
// The import never touches a manual row.
import { type NameSpelling, matchKey, spellingsOf } from "@initle/core";
import { EntitySource, type SQL, sql } from "@initle/db";
import { recountInitialsSql } from "../initials/recount-sql";
import { ENTITY_CLASSES, type EntityClass } from "../names/entity-classes";
import { statement } from "../sql-literals";

/** An entity added by hand: the import left it out or never had it. `id`: the next free entities.id. */
export type NewEntity = { id: number; label: string; entityClass: EntityClass; description: string | null };

/** An owner's alias of an entity, as written, under one initials. */
export type ManualAlias = { entityId: number; alias: string; initials: string };

/**
 * A live manual entity whose label is its one alias, under each of the label's initials readings, and those initials
 * recounted. Added only when no live alias is the label under those initials and every one of `conditions` holds; an
 * id taken since it was read fails them all, so an alias never lands on another entity.
 */
export function manualEntitySql(newEntity: NewEntity, conditions: readonly SQL[] = []): string[] {
  const spellings = requireSpellings(newEntity.label);
  const entityRow = addedEntitySql(newEntity, allOf([isNewName(spellings), ...conditions]));
  // The entity's own row, not the name check, guards its aliases: the first alias added makes the name taken.
  const aliasRows = spellings.flatMap(({ initials }) =>
    addedAliasSql({ entityId: newEntity.id, alias: newEntity.label, initials }, allOf([isAdded(newEntity), ...conditions])),
  );
  return [entityRow, ...aliasRows, recountInitialsSql(spellings.map(({ initials }) => initials))];
}

/**
 * The alias, under its initials, when `isAcceptable` holds: a set no alias had before is added to initials first. An
 * alias the import had and later removed comes back as the owner's, so the next import, which removes only its own,
 * leaves it.
 */
export function addedAliasSql({ entityId, alias, initials }: ManualAlias, isAcceptable: SQL): string[] {
  const initialsRow = statement(sql`INSERT INTO initials (initials) SELECT ${initials} WHERE ${isAcceptable} ON CONFLICT (initials) DO NOTHING`);
  const aliasRow = statement(
    sql`INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source)
      SELECT ${entityId}, ${alias}, (SELECT id FROM initials WHERE initials = ${initials}), ${matchKey(alias)}, ${EntitySource.MANUAL} WHERE ${isAcceptable}
      ON CONFLICT (entity_id, initials_id, match_key) DO UPDATE SET alias = excluded.alias, source = excluded.source, deleted_at = NULL`,
  );
  return [initialsRow, aliasRow];
}

export const isEntityLive = (entityId: number) => sql`EXISTS (SELECT 1 FROM live_entities WHERE id = ${entityId})`;

/** The --class given, as an entity class. */
export function entityClassOf(text: string | undefined): EntityClass {
  const entityClass = ENTITY_CLASSES.find((name) => name === text);
  if (entityClass === undefined) throw new Error(`--class: one of ${ENTITY_CLASSES.join(", ")}.`);
  return entityClass;
}

/** A label's initials readings, with its match key; refused when it has none (digits or another script). */
export function requireSpellings(label: string): NameSpelling[] {
  const spellings = spellingsOf(label);
  if (spellings.length === 0) throw new Error(`"${label}" has no initials: a name is letters only.`);
  return spellings;
}

function addedEntitySql({ id, label, entityClass, description }: NewEntity, isAcceptable: SQL): string {
  return statement(
    sql`INSERT INTO entities (id, source, label, description, class_id)
      SELECT ${id}, ${EntitySource.MANUAL}, ${label}, ${description}, (SELECT id FROM entity_classes WHERE name = ${entityClass}) WHERE ${isAcceptable}`,
  );
}

/** No live alias has these spellings. */
function isNewName(spellings: readonly NameSpelling[]): SQL {
  const initialsList = sql.join(
    spellings.map(({ initials }) => sql`${initials}`),
    sql`, `,
  );
  return sql`NOT EXISTS (SELECT 1 FROM live_entity_aliases a JOIN initials i ON i.id = a.initials_id
    WHERE a.match_key = ${spellings[0]!.matchKey} AND i.initials IN (${initialsList}))`;
}

/** The entity is live as this manual one, not another that took its id. */
const isAdded = ({ id, label }: NewEntity) => sql`EXISTS (SELECT 1 FROM live_entities WHERE id = ${id} AND source = ${EntitySource.MANUAL} AND label = ${label})`;

const allOf = (conditions: readonly SQL[]) => sql.join([...conditions], sql` AND `);
