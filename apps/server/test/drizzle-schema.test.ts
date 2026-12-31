// The Drizzle schema (@initle/db schema.ts) types every query; the migrations make the database. This fails when the
// two differ, so a migration and its schema.ts change ship together: tables, columns (type, NOT NULL, default),
// primary keys, UNIQUE columns, foreign keys (with their actions), indexes (expressions and WHERE too) and CHECKs.
import * as db from "@initle/db";
import { SQL, type SQLiteColumn, SQLiteSyncDialect, SQLiteTable, getTableConfig, getTableName, is } from "@initle/db";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const dialect = new SQLiteSyncDialect();
const textOf = (query: SQL) => dialect.sqlToQuery(query).sql;
/** Compared without case, quotes or spacing: the migrations' formatting isn't the schema's. */
const normalize = (text: string) => text.toLowerCase().replace(/["`]/g, "").replace(/\s+/g, "");

const all = async <T>(query: string, ...binds: unknown[]) => (await env.DB.prepare(query).bind(...binds).all<T>()).results;

const isTable = (value: unknown): value is SQLiteTable => is(value, SQLiteTable);
const tables: SQLiteTable[] = Object.values(db as Record<string, unknown>).filter(isTable);

type ColumnInfo = { name: string; type: string; notnull: number; dflt_value: string | null; pk: number };
type ForeignKeyInfo = { id: number; table: string; from: string; to: string; on_update: string; on_delete: string };
type IndexInfo = { name: string; unique: number; origin: string };

const literal = (value: unknown) => (typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value));

/** What the database says of a table, in the shape the schema is read into below. */
async function migrated(table: string) {
  const columns = await all<ColumnInfo>(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(?) ORDER BY cid`, table);
  const indexes = await all<IndexInfo>(`SELECT name, "unique", origin FROM pragma_index_list(?)`, table);
  const uniques: string[][] = [];
  for (const index of indexes.filter((i) => i.origin === "u")) uniques.push((await all<{ name: string }>("SELECT name FROM pragma_index_info(?) ORDER BY seqno", index.name)).map((c) => c.name));
  const foreignKeys = await all<ForeignKeyInfo>(`SELECT id, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?) ORDER BY id, seq`, table);
  const created = await all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL", table);
  const [ddl] = await all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", table);
  return {
    columns: columns.map((c) => ({ name: c.name, type: c.type.toLowerCase(), notNull: c.notnull === 1, default: c.dflt_value })),
    primaryKey: columns.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => c.name),
    uniques: uniques.map((u) => u.join(",")).sort(),
    foreignKeys: foreignKeysOf(foreignKeys),
    indexes: created.map((i) => normalize(i.sql)).sort(),
    checks: normalize(ddl!.sql).split("check(").length - 1,
    ddl: normalize(ddl!.sql),
  };
}

/** One line per foreign key: pragma_foreign_key_list has a row per column, so a key on two columns is two rows of one id. */
function foreignKeysOf(rows: ForeignKeyInfo[]): string[] {
  const columnsByKey = new Map<number, ForeignKeyInfo[]>();
  for (const row of rows) columnsByKey.set(row.id, [...(columnsByKey.get(row.id) ?? []), row]);
  return [...columnsByKey.values()]
    .map((columns) => {
      const first = columns[0]!;
      const from = columns.map((c) => c.from).join(",");
      const to = columns.map((c) => c.to).join(",");
      return `${from} -> ${first.table}.${to} on update ${first.on_update.toLowerCase()} on delete ${first.on_delete.toLowerCase()}`;
    })
    .sort();
}

/** The same, from the schema. */
function declared(table: SQLiteTable) {
  const config = getTableConfig(table);
  const columnName = (column: SQLiteColumn | SQL) => (is(column, SQL) ? textOf(column) : column.name);
  const compositeKey = config.primaryKeys[0]?.columns.map((c) => c.name);
  return {
    // Drizzle marks every primary key not null. SQLite reports an INTEGER PRIMARY KEY (the rowid) as nullable, and any
    // other primary key of a STRICT table as NOT NULL.
    columns: config.columns.map((c) => ({ name: c.name, type: c.getSQLType(), notNull: c.notNull && !(c.primary && c.getSQLType() === "integer"), default: c.default === undefined ? null : literal(c.default) })),
    primaryKey: compositeKey ?? config.columns.filter((c) => c.primary).map((c) => c.name),
    uniques: config.columns.filter((c) => c.isUnique).map((c) => c.name).sort(),
    foreignKeys: config.foreignKeys
      .map((fk) => {
        const ref = fk.reference();
        const target = `${getTableName(ref.foreignTable)}.${ref.foreignColumns.map((c) => c.name).join(",")}`;
        return `${ref.columns.map((c) => c.name).join(",")} -> ${target} on update ${fk.onUpdate ?? "no action"} on delete ${fk.onDelete ?? "no action"}`;
      })
      .sort(),
    indexes: config.indexes
      .map(({ config: index }) => {
        const where = index.where ? ` WHERE ${textOf(index.where)}` : "";
        return normalize(`CREATE ${index.unique ? "UNIQUE " : ""}INDEX ${index.name} ON ${config.name}(${index.columns.map(columnName).join(", ")})${where}`);
      })
      .sort(),
    checks: config.checks.map((c) => normalize(textOf(c.value))),
  };
}

describe("the Drizzle schema matches the migrated D1 schema", () => {
  it("has the same tables", async () => {
    // Ordinary tables only: Drizzle can't declare the FTS5 table or the shadow tables it keeps.
    const names = await all<{ name: string }>(
      "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations' ORDER BY name",
    );
    expect(tables.map((t) => getTableName(t)).sort()).toEqual(names.map((t) => t.name));
  });

  for (const table of tables) {
    it(`declares ${getTableName(table)} as the migrations leave it`, async () => {
      const real = await migrated(getTableName(table));
      const schema = declared(table);
      expect(schema.columns).toEqual(real.columns);
      expect(schema.primaryKey).toEqual(real.primaryKey);
      expect(schema.uniques).toEqual(real.uniques);
      expect(schema.foreignKeys).toEqual(real.foreignKeys);
      expect(schema.indexes).toEqual(real.indexes);
      for (const check of schema.checks) expect(real.ddl, check).toContain(`check(${check})`);
      expect(schema.checks.length).toBe(real.checks);
    });
  }
});
