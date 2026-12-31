import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { type EntryReview, acceptedSql, rejectedSql } from "../src/reviews/reviews-sql";

const AT = 1_800_000_000_000;

describe("deciding a report", () => {
  it("accepting a should_count adds the entry as a manual alias of the entity named, and marks it accepted", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, AT));
    expect(liveAliases(db, "RP")).toEqual([{ entity_id: pandaId, alias: "Red Panda", match_key: "redpanda", source: "manual" }]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "accepted", reviewed_at: AT });
  });

  it("accepting a should_not_count removes the alias the entry was credited by, and only that one", () => {
    const db = migrated();
    const plantId = addEntity(db, "Robert Plant", ["Bob Plant"]);
    const review = addReview(db, { initials: "BP", entry: "bob plant", reason: "should_not_count", entity_id: plantId });
    apply(db, acceptedSql(review, null, AT));
    expect(liveAliases(db, "BP")).toEqual([]);
    expect(liveAliases(db, "RP").map((row) => row.alias)).toEqual(["Robert Plant"]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "accepted", reviewed_at: AT });
  });

  it("rejecting changes no alias", () => {
    const db = migrated();
    const plantId = addEntity(db, "Robert Plant");
    const review = addReview(db, { initials: "RP", entry: "robert plant", reason: "should_not_count", entity_id: plantId });
    apply(db, rejectedSql(review, AT));
    expect(liveAliases(db, "RP").map((row) => row.alias)).toEqual(["Robert Plant"]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "rejected", reviewed_at: AT });
  });

  it("applied to a report already decided changes nothing: a second run is safe", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, rejectedSql(review, AT));
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, AT + 1));
    expect(liveAliases(db, "RP")).toEqual([]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "rejected", reviewed_at: AT });
  });

  it("accepting a should_count of a removed alias brings it back as the owner's, so an import can't remove it again", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens", ["Red Panda"]);
    db.exec("UPDATE entity_aliases SET deleted_at = 1 WHERE alias = 'Red Panda'");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, AT));
    expect(liveAliases(db, "RP")).toEqual([{ entity_id: pandaId, alias: "Red Panda", match_key: "redpanda", source: "manual" }]);
  });

  it("accepting a should_count as a removed entity changes nothing: the report stays undecided", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").run(pandaId);
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, AT));
    expect(db.prepare("SELECT COUNT(*) AS n FROM entity_aliases WHERE match_key = 'redpanda'").get()).toEqual({ n: 0 });
    expect(decisionOf(db, review.id)).toEqual({ decision: null, reviewed_at: null });
  });

  it("refuses a should_count without the entity it should count as, or an alias that isn't the entry", () => {
    const review: EntryReview = { id: 1, initials: "RP", entry: "red panda", reason: "should_count", entity_id: null };
    expect(() => acceptedSql(review, null, AT)).toThrow(/Name the entity/);
    expect(() => acceptedSql(review, { entityId: 1, alias: "Red Pandas" }, AT)).toThrow(/isn't the entry/);
    expect(() => acceptedSql({ ...review, initials: "R" }, { entityId: 1, alias: "Red Panda" }, AT)).toThrow(/doesn't fit R/);
  });
});

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "server", "migrations");
// From the names data on: 0028 and 0029 make the tables 0030 replaces, 0031 the review queue and the live views.
const MIGRATIONS = readdirSync(MIGRATIONS_DIR).filter((file) => file >= "0028" && file < "0032");

function migrated(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  for (const migration of MIGRATIONS) db.exec(readFileSync(join(MIGRATIONS_DIR, migration), "utf8"));
  db.exec("INSERT INTO entity_classes (name) VALUES ('other')");
  return db;
}

const apply = (db: DatabaseSync, statements: readonly string[]) => statements.forEach((statement) => db.exec(statement));

let wikidataIds = 0;

/** An entity with its label and `aliases`, each under its plain initials. */
function addEntity(db: DatabaseSync, label: string, aliases: string[] = []): number {
  const { id } = db.prepare("INSERT INTO entities (source, wikidata_id, label, class_id, wikipedia_views) VALUES ('wikidata', ?, ?, 1, 1000) RETURNING id").get(++wikidataIds, label) as {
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

function addReview(db: DatabaseSync, review: Omit<EntryReview, "id">): EntryReview {
  const { id } = db
    .prepare("INSERT INTO entry_reviews (initials, entry, reason, entity_id, occurrences) VALUES (?, ?, ?, ?, 1) RETURNING id")
    .get(review.initials, review.entry, review.reason, review.entity_id) as { id: number };
  return { id, ...review };
}

const liveAliases = (db: DatabaseSync, initials: string) =>
  db
    .prepare("SELECT a.entity_id, a.alias, a.match_key, a.source FROM live_entity_aliases a JOIN initials i ON i.id = a.initials_id WHERE i.initials = ? ORDER BY a.id")
    .all(initials)
    .map((row) => ({ ...row }));

const decisionOf = (db: DatabaseSync, id: number) => ({ ...(db.prepare("SELECT decision, reviewed_at FROM entry_reviews WHERE id = ?").get(id) as object) });
