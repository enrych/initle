// D1 refuses any query that touches its internal _cf_ tables, and Drizzle Studio's foreign-key lookup scans every
// table in sqlite_master, so opening a table fails with SQLITE_AUTH (drizzle-team/drizzle-orm#6870). Studio's own
// d1-http client sends each query as JSON.stringify({ sql, params }): rewrite that scan to skip _cf_ tables.
// Delete this file and its import in drizzle.config.ts once #6870 ships.
const SQLITE_MASTER_SCAN = /FROM\s+sqlite_master(\s+AS)?\s+m\b/gi;
const VISIBLE_TABLES_SCAN = "FROM (SELECT * FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\') AS m";

const isD1Query = (value: unknown): value is { sql: string; params: unknown } =>
  typeof value === "object" && value !== null && typeof (value as { sql?: unknown }).sql === "string" && "params" in value;

const stringify = JSON.stringify;
JSON.stringify = function (this: JSON, value: unknown, ...rest: unknown[]) {
  const sent = isD1Query(value) ? { ...value, sql: value.sql.replace(SQLITE_MASTER_SCAN, VISIBLE_TABLES_SCAN) } : value;
  return (stringify as (...args: unknown[]) => string).call(this, sent, ...rest);
} as typeof JSON.stringify;
