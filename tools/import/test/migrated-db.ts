import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server", "migrations");

/** An in-memory database made by every migration the deploy applies, with one entity class. */
export function migrated(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const migration of readdirSync(MIGRATIONS_DIR).sort()) db.exec(readFileSync(join(MIGRATIONS_DIR, migration), "utf8"));
  db.exec("INSERT INTO entity_classes (name) VALUES ('other')");
  return db;
}
