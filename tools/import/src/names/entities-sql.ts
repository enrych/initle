// The SQL that writes the names data to D1: idempotent, so a file applied twice, or a run stopped partway and
// started again, leaves the same rows. The import is the only writer of rows of source 'wikidata', and never
// touches another: an entity is upserted by its Wikidata item (its id stays); of its aliases, those no longer made
// are removed (deleted_at), new ones inserted, and one that stays keeps its row and id. A manual alias, a removed
// alias and every alias of a removed entity are left as they are: the import never revives what a review took out.
import { entities, entityAliases, entityClasses, initials, type SQL, sql } from "@initle/db";
import { columnName, literalSql, statement, tableName } from "../sql-literals";
import { ENTITY_CLASSES } from "./entity-classes";
import type { IndexedEntity } from "./indexed-entity";

// D1 takes statements of up to 100 KB (https://developers.cloudflare.com/d1/platform/limits/); rows are measured as
// written, and a statement's rows stop before this, which leaves room for its own words.
const ROWS_BYTES = 90_000;
const ROW_SEPARATOR_BYTES = ", ".length;
const IDS_PER_STATEMENT = 5_000;

const IMPORT_SOURCE = sql`'wikidata'`;
// The time a file is applied, in ms like every *_at column.
const NOW_MS = sql.raw("CAST(unixepoch('subsec') * 1000 AS INTEGER)");

const ENTITIES = tableName(entities);
const ALIASES = tableName(entityAliases);
const CLASSES = tableName(entityClasses);
const INITIALS = tableName(initials);
const ID = columnName(entities.id);
const WIKIDATA_ID = columnName(entities.wikidata_id);
const LABEL = columnName(entities.label);
const DESCRIPTION = columnName(entities.description);
const CLASS_ID = columnName(entities.class_id);
const VIEWS = columnName(entities.wikipedia_views);
const SOURCE = columnName(entities.source);
const DELETED_AT = columnName(entities.deleted_at);
const ENTITY_ID = columnName(entityAliases.entity_id);
const ALIAS = columnName(entityAliases.alias);
const INITIALS_ID = columnName(entityAliases.initials_id);
const MATCH_KEY = columnName(entityAliases.match_key);
const INITIALS_TEXT = columnName(initials.initials);
const CLASS_NAME = columnName(entityClasses.name);
// What an import writes of an entity, and rewrites when a new build has it differently.
const ENTITY_DATA = [LABEL, DESCRIPTION, CLASS_ID, VIEWS];

/** Entities written together: their rows, their aliases' rows and their initials, each under the statement limit. */
type Group = { entityRows: string[]; aliasRows: string[]; initials: Set<string>; entityBytes: number; aliasBytes: number };

/**
 * The statements writing these entities, in order: every entity class, then per group the initials, the entities
 * upserted, and their aliases brought up to date.
 */
export function entitiesSql(indexed: readonly IndexedEntity[]): string[] {
  return [upsertEntityClasses(), ...groupsOf(indexed).flatMap((group) => [upsertInitials(group), upsertEntities(group), removeOldAliases(group), upsertAliases(group)])];
}

/**
 * The statements taking entities the batch no longer has (an article deleted, a Wikidata class no longer allowed) out
 * of the game: their import aliases are removed. The entity rows stay, as answers refer to them, and so do manual
 * aliases.
 */
export function removedEntitiesSql(wikidataIds: readonly number[]): string[] {
  const statements = [];
  for (let i = 0; i < wikidataIds.length; i += IDS_PER_STATEMENT) {
    const ids = sql.raw(wikidataIds.slice(i, i + IDS_PER_STATEMENT).join(", "));
    const removed = sql`SELECT ${ID} FROM ${ENTITIES} WHERE ${WIKIDATA_ID} IN (${ids})`;
    statements.push(statement(sql`UPDATE ${ALIASES} SET ${DELETED_AT} = ${NOW_MS} WHERE ${liveImportAlias()} AND ${ENTITY_ID} IN (${removed})`));
  }
  return statements;
}

/** Entities in order, in groups whose entity rows and alias rows each fit one statement. */
function groupsOf(indexed: readonly IndexedEntity[]): Group[] {
  const groups: Group[] = [];
  let group: Group | null = null;
  for (const entity of indexed) {
    const entityRow = literalSql(sql`(${entity.wikidataId}, ${entity.label}, ${entity.description}, ${entity.entityClass}, ${entity.wikipediaViews})`);
    const aliasRows = entity.aliases.map((a, position) => literalSql(sql`(${entity.wikidataId}, ${a.alias}, ${a.initials}, ${a.matchKey}, ${position})`));
    const entityBytes = bytesOf([entityRow]);
    const aliasBytes = bytesOf(aliasRows);
    if (aliasBytes > ROWS_BYTES) throw new Error(`Q${entity.wikidataId} has too many aliases for one statement.`);
    if (!group || group.entityBytes + entityBytes > ROWS_BYTES || group.aliasBytes + aliasBytes > ROWS_BYTES) {
      group = { entityRows: [], aliasRows: [], initials: new Set(), entityBytes: 0, aliasBytes: 0 };
      groups.push(group);
    }
    group.entityRows.push(entityRow);
    group.aliasRows.push(...aliasRows);
    for (const alias of entity.aliases) group.initials.add(alias.initials);
    group.entityBytes += entityBytes;
    group.aliasBytes += aliasBytes;
  }
  return groups;
}

const bytesOf = (rows: readonly string[]) => rows.reduce((sum, row) => sum + Buffer.byteLength(row) + ROW_SEPARATOR_BYTES, 0);

const values = (rows: readonly string[]) => sql.raw(rows.join(", "));

/** Parts of one statement, a space between: it stays on one line. */
const words = (...parts: SQL[]) => sql.join(parts, sql.raw(" "));

const liveImportAlias = () => sql`${SOURCE} = ${IMPORT_SOURCE} AND ${DELETED_AT} IS NULL`;

const upsertEntityClasses = () =>
  statement(sql`INSERT INTO ${CLASSES} (${CLASS_NAME}) VALUES ${values(ENTITY_CLASSES.map((name) => literalSql(sql`(${name})`)))} ON CONFLICT (${CLASS_NAME}) DO NOTHING`);

const upsertInitials = (group: Group) =>
  statement(sql`INSERT INTO ${INITIALS} (${INITIALS_TEXT}) VALUES ${values([...group.initials].map((text) => literalSql(sql`(${text})`)))} ON CONFLICT (${INITIALS_TEXT}) DO NOTHING`);

// "WHERE true" lets SQLite read the ON CONFLICT clause after an INSERT … SELECT as the upsert's. A removed entity's
// deleted_at is never written, so it stays removed.
const upsertEntities = (group: Group) =>
  statement(
    words(
      sql`WITH entity (${WIKIDATA_ID}, ${LABEL}, ${DESCRIPTION}, class_name, ${VIEWS}) AS (VALUES ${values(group.entityRows)})`,
      sql`INSERT INTO ${ENTITIES} (${SOURCE}, ${WIKIDATA_ID}, ${LABEL}, ${DESCRIPTION}, ${CLASS_ID}, ${VIEWS})`,
      sql`SELECT ${IMPORT_SOURCE}, entity.${WIKIDATA_ID}, entity.${LABEL}, entity.${DESCRIPTION}, ${CLASSES}.${ID}, entity.${VIEWS} FROM entity JOIN ${CLASSES} ON ${CLASSES}.${CLASS_NAME} = entity.class_name WHERE true`,
      sql`ON CONFLICT (${WIKIDATA_ID}) DO UPDATE SET ${sql.join(ENTITY_DATA.map((column) => sql`${column} = excluded.${column}`), sql`, `)}`,
      sql`WHERE ${sql.join(ENTITY_DATA.map((column) => sql`${ENTITIES}.${column} IS NOT excluded.${column}`), sql` OR `)}`,
    ),
  );

/** The group's aliases as made, with their entity's and initials' ids: of live entities only. */
const madeAliases = (group: Group): SQL =>
  words(
    sql`WITH alias_row (${WIKIDATA_ID}, ${ALIAS}, initials_text, ${MATCH_KEY}, position) AS (VALUES ${values(group.aliasRows)}),`,
    sql`made (${ENTITY_ID}, ${ALIAS}, ${INITIALS_ID}, ${MATCH_KEY}, position) AS (SELECT ${ENTITIES}.${ID}, alias_row.${ALIAS}, ${INITIALS}.${ID}, alias_row.${MATCH_KEY}, alias_row.position`,
    sql`FROM alias_row JOIN ${ENTITIES} ON ${ENTITIES}.${WIKIDATA_ID} = alias_row.${WIKIDATA_ID} JOIN ${INITIALS} ON ${INITIALS}.${INITIALS_TEXT} = alias_row.initials_text WHERE ${ENTITIES}.${DELETED_AT} IS NULL)`,
  );

// Every entity written has an alias (its label's), so the made aliases name every live entity of the group.
const removeOldAliases = (group: Group) =>
  statement(
    words(
      madeAliases(group),
      sql`UPDATE ${ALIASES} SET ${DELETED_AT} = ${NOW_MS} WHERE ${liveImportAlias()} AND ${ENTITY_ID} IN (SELECT ${ENTITY_ID} FROM made)`,
      sql`AND NOT EXISTS (SELECT 1 FROM made WHERE made.${ENTITY_ID} = ${ALIASES}.${ENTITY_ID} AND made.${INITIALS_ID} = ${ALIASES}.${INITIALS_ID} AND made.${MATCH_KEY} = ${ALIASES}.${MATCH_KEY})`,
    ),
  );

// New rows are inserted in each entity's order (its label first, then its alternate names best known first), so their
// ids follow it. An existing row is rewritten only while it is the import's and live: a manual or removed alias of the
// same spelling stays as it is.
const upsertAliases = (group: Group) =>
  statement(
    words(
      madeAliases(group),
      sql`INSERT INTO ${ALIASES} (${ENTITY_ID}, ${ALIAS}, ${INITIALS_ID}, ${MATCH_KEY}, ${SOURCE}) SELECT ${ENTITY_ID}, ${ALIAS}, ${INITIALS_ID}, ${MATCH_KEY}, ${IMPORT_SOURCE} FROM made WHERE true ORDER BY ${ENTITY_ID}, position`,
      sql`ON CONFLICT (${ENTITY_ID}, ${INITIALS_ID}, ${MATCH_KEY}) DO UPDATE SET ${ALIAS} = excluded.${ALIAS}`,
      sql`WHERE ${ALIASES}.${SOURCE} = ${IMPORT_SOURCE} AND ${ALIASES}.${DELETED_AT} IS NULL AND ${ALIASES}.${ALIAS} IS NOT excluded.${ALIAS}`,
    ),
  );
