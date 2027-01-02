import type { DatabaseSync } from "node:sqlite";

export const apply = (db: DatabaseSync, statements: readonly string[]) => statements.forEach((statement) => db.exec(statement));

/** As wrangler applies a file: every statement or none. */
export function applyAsOne(db: DatabaseSync, statements: readonly string[]): void {
  db.exec("BEGIN");
  try {
    apply(db, statements);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

let wikidataIds = 0;

/** The views addEntity gives an entity. */
export const IMPORTED_VIEWS = 1000;

/** An imported entity with its label and `aliases`, each under its plain initials. */
export function addEntity(db: DatabaseSync, label: string, aliases: string[] = []): number {
  const { id } = db.prepare("INSERT INTO entities (source, wikidata_id, label, class_id, wikipedia_views) VALUES ('wikidata', ?, ?, 1, ?) RETURNING id").get(++wikidataIds, label, IMPORTED_VIEWS) as {
    id: number;
  };
  for (const alias of [label, ...aliases]) {
    const initials = alias.split(" ").map((word) => word[0]!.toUpperCase()).join("");
    db.prepare("INSERT INTO initials (initials) VALUES (?) ON CONFLICT DO NOTHING").run(initials);
    db.prepare("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) SELECT ?, ?, id, ?, 'wikidata' FROM initials WHERE initials = ?").run(
      id,
      alias,
      alias.toLowerCase().replace(/[^a-z]/g, ""),
      initials,
    );
  }
  return id;
}

/** The aliases that count for `initials`, in the order they were added. */
export const liveAliases = (db: DatabaseSync, initials: string) =>
  db
    .prepare("SELECT a.entity_id, a.alias, a.match_key, a.source FROM live_entity_aliases a JOIN initials i ON i.id = a.initials_id WHERE i.initials = ? ORDER BY a.id")
    .all(initials)
    .map((row) => ({ ...row }));

/** The views from which an entity is well known (the well_known_min_views setting). */
export const setWellKnownMinViews = (db: DatabaseSync, views: number) => db.prepare("UPDATE settings SET value = ? WHERE name = 'well_known_min_views'").run(JSON.stringify(views));

/** The initials' stored count of well-known entities. */
export const wellKnownCount = (db: DatabaseSync, initials: string) => (db.prepare("SELECT well_known_count AS n FROM initials WHERE initials = ?").get(initials) as { n: number }).n;
