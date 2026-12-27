// The SQL that writes names to D1: idempotent, so a file applied twice, or a run stopped partway and started
// again, leaves the same rows. A name is upserted by its Wikidata item (its id stays); its spellings are replaced,
// each with the name's fame (the copy the server's index on (initials, fame) reads).
// wrangler applies files and can't bind parameters, so values are written as SQL literals (Drizzle's).
import { chunk, type NameSpelling } from "@initle/core";
import { getTableName, names, nameSpellings, type SQL, type SQLiteColumn, SQLiteSyncDialect, sql } from "@initle/db";
import type { IndexedName } from "./indexed-name";

// D1 takes statements of up to 100 KB (https://developers.cloudflare.com/d1/platform/limits/). A name is at most
// a few hundred bytes; a famous one can have hundreds of spellings, so those are split by size.
const NAMES_PER_STATEMENT = 100;
const STATEMENT_BYTES = 90_000;
/** A spelling row's bytes beyond its values: quotes, commas, brackets. */
const ROW_OVERHEAD_BYTES = 16;

const dialect = new SQLiteSyncDialect();
const statement = (query: SQL) => `${dialect.sqlToQuery(query.inlineParams()).sql};`;
const column = (c: SQLiteColumn) => sql.raw(c.name);
const NAMES = sql.raw(getTableName(names));
const SPELLINGS = sql.raw(getTableName(nameSpellings));

/** The statements writing these names, in order: per group, the names, then their spellings replaced. */
export function namesSql(indexed: readonly IndexedName[]): string[] {
  return chunk(indexed, NAMES_PER_STATEMENT).flatMap((group) => [upsertNames(group), deleteSpellings(group), ...spellingRowsBySize(group).map(insertSpellings)]);
}

type SpellingRow = NameSpelling & { wikidataId: number };

/** The group's spellings, in parts that each make a statement under D1's limit. */
function spellingRowsBySize(group: readonly IndexedName[]): SpellingRow[][] {
  const parts: SpellingRow[][] = [[]];
  let bytes = 0;
  for (const row of group.flatMap((n) => n.spellings.map((s) => ({ ...s, wikidataId: n.wikidataId })))) {
    const rowBytes = Buffer.byteLength(row.initials + row.matchKey + row.soundKey + String(row.wikidataId)) + ROW_OVERHEAD_BYTES;
    if (bytes + rowBytes > STATEMENT_BYTES) {
      parts.push([]);
      bytes = 0;
    }
    parts.at(-1)!.push(row);
    bytes += rowBytes;
  }
  return parts.filter((part) => part.length);
}

function upsertNames(group: readonly IndexedName[]): string {
  const rows = group.map((n) => sql`(${n.wikidataId}, ${n.name}, ${n.fame})`);
  return statement(
    sql`INSERT INTO ${NAMES} (${column(names.wikidata_id)}, ${column(names.name)}, ${column(names.fame)}) VALUES ${sql.join(rows, sql`, `)} ON CONFLICT (${column(names.wikidata_id)}) DO UPDATE SET ${column(names.name)} = excluded.${column(names.name)}, ${column(names.fame)} = excluded.${column(names.fame)}`,
  );
}

function deleteSpellings(group: readonly IndexedName[]): string {
  return statement(sql`DELETE FROM ${SPELLINGS} WHERE ${column(nameSpellings.name_id)} IN (${idsOf(group)})`);
}

function insertSpellings(spellings: readonly SpellingRow[]): string {
  const rows = spellings.map((s) => sql`(${s.initials}, ${s.matchKey}, ${s.wikidataId}, ${s.soundKey})`);
  // fame is the name's, copied from the row just upserted: name_spellings.fame must always equal names.fame.
  return statement(
    sql`INSERT INTO ${SPELLINGS} (${column(nameSpellings.initials)}, ${column(nameSpellings.match_key)}, ${column(nameSpellings.name_id)}, ${column(nameSpellings.sound_key)}, ${column(nameSpellings.fame)}) SELECT v.column1, v.column2, n.${column(names.id)}, v.column4, n.${column(names.fame)} FROM (VALUES ${sql.join(rows, sql`, `)}) v JOIN ${NAMES} n ON n.${column(names.wikidata_id)} = v.column3`,
  );
}

/** The rows' ids, looked up by their Wikidata items. */
const idsOf = (group: readonly IndexedName[]) =>
  sql`SELECT ${column(names.id)} FROM ${NAMES} WHERE ${column(names.wikidata_id)} IN (${sql.join(
    group.map((n) => sql`${n.wikidataId}`),
    sql`, `,
  )})`;
