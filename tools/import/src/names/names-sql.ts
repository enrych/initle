// The SQL that writes names to D1: idempotent, so a file applied twice, or a run stopped partway and started
// again, leaves the same rows. A name is upserted by its Wikidata item (its id stays); of its spellings, those no
// longer made are deleted and new ones inserted, so a spelling that stays keeps its row (and its id). Each spelling
// carries its own fame (name_spellings.fame: the name's for its title, else its redirect's views); the import is its
// one writer.
// A name carries its details and each spelling the text it is read from, for the reveal.
import { kindIdOf } from "@initle/core";
import { names, nameSpellings, type SQL, sql } from "@initle/db";
import { columnName, literalSql, statement, tableName } from "../sql-literals";
import type { IndexedName } from "./indexed-name";

// D1 takes statements of up to 100 KB (https://developers.cloudflare.com/d1/platform/limits/); rows are measured as
// written, and a statement's rows stop before this, which leaves room for its own words.
const ROWS_BYTES = 90_000;
const ROW_SEPARATOR_BYTES = ", ".length;

const NAMES = tableName(names);
const SPELLINGS = tableName(nameSpellings);
const INITIALS = columnName(nameSpellings.initials);
const MATCH_KEY = columnName(nameSpellings.match_key);
const SOUND_KEY = columnName(nameSpellings.sound_key);
const NAME_ID = columnName(nameSpellings.name_id);
const FAME = columnName(nameSpellings.fame);
const SPELLING = columnName(nameSpellings.spelling);
const NAME = columnName(names.name);
// A name's details, in the order its rows write them.
const DETAILS = [names.description, names.kind_id, names.year, names.country].map(columnName);
const WIKIDATA_ID = columnName(names.wikidata_id);

/** A group of names written together: their rows and their spellings' rows, as SQL, each under the statement limit. */
type Group = { nameRows: string[]; spellingRows: string[]; nameBytes: number; spellingBytes: number };

/** The statements writing these names, in order: per group, the names upserted, then their spellings brought up to date. */
export function namesSql(indexed: readonly IndexedName[]): string[] {
  return groupsOf(indexed).flatMap((group) => [upsertNames(group), deleteOldSpellings(group), insertNewSpellings(group)]);
}

/** Names in order, in groups whose name rows and spelling rows each fit one statement. */
function groupsOf(indexed: readonly IndexedName[]): Group[] {
  const groups: Group[] = [];
  let group: Group | null = null;
  for (const name of indexed) {
    const nameRow = literalSql(sql`(${name.wikidataId}, ${name.name}, ${name.details.description}, ${kindIdOf(name.details.kind)}, ${name.details.year}, ${name.details.country}, ${name.fame})`);
    const spellingRows = name.spellings.map((s, position) => literalSql(sql`(${s.initials}, ${s.matchKey}, ${name.wikidataId}, ${s.soundKey}, ${s.spelling}, ${s.fame}, ${position})`));
    const nameBytes = bytesOf([nameRow]);
    const spellingBytes = bytesOf(spellingRows);
    if (spellingBytes > ROWS_BYTES) throw new Error(`Q${name.wikidataId} has too many spellings for one statement.`);
    if (!group || group.nameBytes + nameBytes > ROWS_BYTES || group.spellingBytes + spellingBytes > ROWS_BYTES) {
      group = { nameRows: [], spellingRows: [], nameBytes: 0, spellingBytes: 0 };
      groups.push(group);
    }
    group.nameRows.push(nameRow);
    group.spellingRows.push(...spellingRows);
    group.nameBytes += nameBytes;
    group.spellingBytes += spellingBytes;
  }
  return groups;
}

const bytesOf = (rows: readonly string[]) => rows.reduce((sum, row) => sum + Buffer.byteLength(row) + ROW_SEPARATOR_BYTES, 0);

const values = (rows: readonly string[]) => sql.raw(rows.join(", "));

/** Parts of one statement, a space between: it stays on one line. */
const words = (...parts: SQL[]) => sql.join(parts, sql.raw(" "));

const upsertNames = (group: Group) =>
  statement(
    words(
      sql`INSERT INTO ${NAMES} (${WIKIDATA_ID}, ${NAME}, ${sql.join(DETAILS, sql`, `)}, ${columnName(names.fame)}) VALUES ${values(group.nameRows)}`,
      sql`ON CONFLICT (${WIKIDATA_ID}) DO UPDATE SET ${sql.join([NAME, ...DETAILS, columnName(names.fame)].map((column) => sql`${column} = excluded.${column}`), sql`, `)}`,
    ),
  );

/** The group's new spellings, as a table to read from, with each one's name id. */
const newSpellings = (group: Group): SQL =>
  words(
    sql`WITH spelling (${INITIALS}, ${MATCH_KEY}, ${WIKIDATA_ID}, ${SOUND_KEY}, ${SPELLING}, ${FAME}, position) AS (VALUES ${values(group.spellingRows)}),`,
    sql`made (${INITIALS}, ${MATCH_KEY}, ${NAME_ID}, ${SOUND_KEY}, ${FAME}, ${SPELLING}, position) AS (SELECT spelling.${INITIALS}, spelling.${MATCH_KEY}, ${NAMES}.${columnName(names.id)}, spelling.${SOUND_KEY}, spelling.${FAME}, spelling.${SPELLING}, spelling.position FROM spelling JOIN ${NAMES} USING (${WIKIDATA_ID}))`,
  );

// Every name written has a spelling (its own name's), so the new spellings name every name of the group.
const deleteOldSpellings = (group: Group) =>
  statement(
    words(
      newSpellings(group),
      sql`DELETE FROM ${SPELLINGS} WHERE ${NAME_ID} IN (SELECT ${NAME_ID} FROM made)`,
      sql`AND NOT EXISTS (SELECT 1 FROM made WHERE made.${NAME_ID} = ${SPELLINGS}.${NAME_ID} AND made.${INITIALS} = ${SPELLINGS}.${INITIALS} AND made.${MATCH_KEY} = ${SPELLINGS}.${MATCH_KEY})`,
    ),
  );

// "WHERE true" lets SQLite read the ON CONFLICT clause after an INSERT … SELECT as the upsert's. New rows are inserted
// in each name's order (its own name first, then its alternate names best known first), so their ids follow it: the
// reveal reads a name's spellings in id order.
const insertNewSpellings = (group: Group) =>
  statement(
    words(
      newSpellings(group),
      sql`INSERT INTO ${SPELLINGS} (${INITIALS}, ${MATCH_KEY}, ${NAME_ID}, ${SOUND_KEY}, ${FAME}, ${SPELLING}) SELECT ${INITIALS}, ${MATCH_KEY}, ${NAME_ID}, ${SOUND_KEY}, ${FAME}, ${SPELLING} FROM made WHERE true ORDER BY ${NAME_ID}, position`,
      sql`ON CONFLICT (${INITIALS}, ${MATCH_KEY}, ${NAME_ID}) DO UPDATE SET ${SOUND_KEY} = excluded.${SOUND_KEY}, ${FAME} = excluded.${FAME}, ${SPELLING} = excluded.${SPELLING}`,
      sql`WHERE ${SOUND_KEY} IS NOT excluded.${SOUND_KEY} OR ${FAME} IS NOT excluded.${FAME} OR ${SPELLING} IS NOT excluded.${SPELLING}`,
    ),
  );
