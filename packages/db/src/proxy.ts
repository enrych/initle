// A driver that hands each statement to a function: tools/import runs them through wrangler.
export { type SqliteRemoteDatabase as ProxyDatabase, drizzle as proxyDatabase } from "drizzle-orm/sqlite-proxy";
