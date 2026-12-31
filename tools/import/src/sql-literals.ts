// SQL files for wrangler, which applies a file and can't bind parameters: statements with their values written in as
// SQL literals (Drizzle's), and names written bare, as the migrations do.
import { getTableName, type SQL, type SQLiteColumn, SQLiteSyncDialect, type SQLiteTable, sql } from "@initle/db";

const dialect = new SQLiteSyncDialect();

/** The SQL text of a query or a fragment of one, its values inlined. */
export const literalSql = (query: SQL) => dialect.sqlToQuery(query.inlineParams()).sql;

/** One statement of a file. */
export const statement = (query: SQL) => `${literalSql(query)};`;

export const columnName = (column: SQLiteColumn) => sql.raw(column.name);

export const tableName = (table: SQLiteTable) => sql.raw(getTableName(table));
