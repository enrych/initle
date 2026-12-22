// The Worker's driver: D1, or a D1 session (read replication). One statement or batch is one D1 trip, as without it.
export { type DrizzleD1Database as Database, drizzle as database } from "drizzle-orm/d1";
