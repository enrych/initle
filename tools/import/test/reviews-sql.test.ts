import { ENTRY_REVIEW_NOTE_MAX } from "@initle/db";
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { type EntryReview, type NewEntity, acceptedAsNewEntitySql, acceptedSql, decisionNoteOf, entityClassOf, rejectedSql } from "../src/reviews/reviews-sql";
import { migrated } from "./migrated-db";

const AT = 1_800_000_000_000;
const DECIDED = { at: AT, note: null };

describe("deciding a report", () => {
  it("accepting a should_count adds the entry as a manual alias of the entity named, and marks it accepted", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, DECIDED));
    expect(liveAliases(db, "RP")).toEqual([{ entity_id: pandaId, alias: "Red Panda", match_key: "redpanda", source: "manual" }]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "accepted", reviewed_at: AT, decision_note: null });
  });

  it("accepting a should_not_count removes the alias the entry was credited by, and only that one", () => {
    const db = migrated();
    const plantId = addEntity(db, "Robert Plant", ["Bob Plant"]);
    const review = addReview(db, { initials: "BP", entry: "bob plant", reason: "should_not_count", entity_id: plantId });
    apply(db, acceptedSql(review, null, DECIDED));
    expect(liveAliases(db, "BP")).toEqual([]);
    expect(liveAliases(db, "RP").map((row) => row.alias)).toEqual(["Robert Plant"]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "accepted", reviewed_at: AT, decision_note: null });
  });

  it("rejecting changes no alias", () => {
    const db = migrated();
    const plantId = addEntity(db, "Robert Plant");
    const review = addReview(db, { initials: "RP", entry: "robert plant", reason: "should_not_count", entity_id: plantId });
    apply(db, rejectedSql(review, DECIDED));
    expect(liveAliases(db, "RP").map((row) => row.alias)).toEqual(["Robert Plant"]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "rejected", reviewed_at: AT, decision_note: null });
  });

  it("applied to a report already decided changes nothing: a second run is safe", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, rejectedSql(review, DECIDED));
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, { at: AT + 1, note: null }));
    expect(liveAliases(db, "RP")).toEqual([]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "rejected", reviewed_at: AT, decision_note: null });
  });

  it("accepting a should_count of a removed alias brings it back as the owner's, so an import can't remove it again", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens", ["Red Panda"]);
    db.exec("UPDATE entity_aliases SET deleted_at = 1 WHERE alias = 'Red Panda'");
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, DECIDED));
    expect(liveAliases(db, "RP")).toEqual([{ entity_id: pandaId, alias: "Red Panda", match_key: "redpanda", source: "manual" }]);
  });

  it("accepting a should_count as a removed entity changes nothing: the report stays undecided", () => {
    const db = migrated();
    const pandaId = addEntity(db, "Ailurus fulgens");
    db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").run(pandaId);
    const review = addReview(db, { initials: "RP", entry: "red panda", reason: "should_count", entity_id: null });
    apply(db, acceptedSql(review, { entityId: pandaId, alias: "Red Panda" }, DECIDED));
    expect(db.prepare("SELECT COUNT(*) AS n FROM entity_aliases WHERE match_key = 'redpanda'").get()).toEqual({ n: 0 });
    expect(decisionOf(db, review.id)).toEqual({ decision: null, reviewed_at: null, decision_note: null });
  });

  it("keeps the note on why, with either decision", () => {
    const db = migrated();
    const iodine = addReview(db, { initials: "I", entry: "iodine", reason: "should_count", entity_id: null });
    const plantId = addEntity(db, "Robert Plant", ["Bob Plant"]);
    const plant = addReview(db, { initials: "BP", entry: "bob plant", reason: "should_not_count", entity_id: plantId });
    apply(db, rejectedSql(iodine, { at: AT, note: "Chemical element: substances aren't proper names." }));
    apply(db, acceptedSql(plant, null, { at: AT, note: "A nickname nobody uses." }));
    expect(decisionOf(db, iodine.id)).toEqual({ decision: "rejected", reviewed_at: AT, decision_note: "Chemical element: substances aren't proper names." });
    expect(decisionOf(db, plant.id).decision_note).toBe("A nickname nobody uses.");
  });

  it("refuses a should_count without the entity it should count as, or an alias that isn't the entry", () => {
    const review: EntryReview = { id: 1, initials: "RP", entry: "red panda", reason: "should_count", entity_id: null };
    expect(() => acceptedSql(review, null, DECIDED)).toThrow(/Name the entity/);
    expect(() => acceptedSql(review, { entityId: 1, alias: "Red Pandas" }, DECIDED)).toThrow(/isn't the entry/);
    expect(() => acceptedSql({ ...review, initials: "R" }, { entityId: 1, alias: "Red Panda" }, DECIDED)).toThrow(/doesn't fit R/);
  });
});

describe("accepting a report as a new entity", () => {
  const CAMPUS: Omit<NewEntity, "id"> = { label: "Campus", entityClass: "brand", description: "Indian footwear brand" };

  it("adds a live manual entity whose alias, the entry as written, counts for the report's initials, and marks it accepted", () => {
    const db = migrated();
    db.exec("INSERT INTO entity_classes (name) VALUES ('brand')");
    const campusId = addEntity(db, "Cambridge") + 1;
    const review = addReview(db, { initials: "C", entry: "campus", reason: "should_count", entity_id: null });
    apply(db, acceptedAsNewEntitySql(review, { id: campusId, ...CAMPUS }, DECIDED));
    expect(db.prepare("SELECT e.source, e.wikidata_id, e.label, e.description, c.name AS class, e.wikipedia_views FROM live_entities e JOIN entity_classes c ON c.id = e.class_id WHERE e.id = ?").get(campusId)).toEqual({
      source: "manual",
      wikidata_id: null,
      label: "Campus",
      description: "Indian footwear brand",
      class: "brand",
      wikipedia_views: null,
    });
    expect(liveAliases(db, "C")).toEqual([
      { entity_id: campusId - 1, alias: "Cambridge", match_key: "cambridge", source: "wikidata" },
      { entity_id: campusId, alias: "Campus", match_key: "campus", source: "manual" },
    ]);
    expect(decisionOf(db, review.id)).toEqual({ decision: "accepted", reviewed_at: AT, decision_note: null });
  });

  it("applied again to the report now decided, adds nothing more", () => {
    const db = migrated();
    db.exec("INSERT INTO entity_classes (name) VALUES ('brand')");
    const review = addReview(db, { initials: "C", entry: "campus", reason: "should_count", entity_id: null });
    apply(db, acceptedAsNewEntitySql(review, { id: 1, ...CAMPUS }, DECIDED));
    apply(db, acceptedAsNewEntitySql(review, { id: 2, ...CAMPUS }, { at: AT + 1, note: null }));
    expect(db.prepare("SELECT id FROM entities").all().map((row) => row.id)).toEqual([1]);
    expect(decisionOf(db, review.id).reviewed_at).toBe(AT);
  });

  it("fails as a whole when its id was taken since it was read: no alias lands on the other entity", () => {
    const db = migrated();
    db.exec("INSERT INTO entity_classes (name) VALUES ('brand')");
    const takenId = addEntity(db, "Cambridge");
    const review = addReview(db, { initials: "C", entry: "campus", reason: "should_count", entity_id: null });
    expect(() => applyAsOne(db, acceptedAsNewEntitySql(review, { id: takenId, ...CAMPUS }, DECIDED))).toThrow(/UNIQUE constraint failed: entities.id/);
    expect(liveAliases(db, "C").map((row) => row.alias)).toEqual(["Cambridge"]);
    expect(decisionOf(db, review.id).decision).toBeNull();
  });

  it("refuses a label that isn't the entry, or a should_not_count", () => {
    const review: EntryReview = { id: 1, initials: "C", entry: "campus", reason: "should_count", entity_id: null };
    expect(() => acceptedAsNewEntitySql(review, { id: 1, ...CAMPUS, label: "Campus Shoes" }, DECIDED)).toThrow(/isn't the entry/);
    expect(() => acceptedAsNewEntitySql({ ...review, reason: "should_not_count", entity_id: 1 }, { id: 2, ...CAMPUS }, DECIDED)).toThrow(/Only a should_count/);
  });
});

describe("a new entity's class (--class)", () => {
  it("is one of the entity classes, or refused", () => {
    expect(entityClassOf("tv series")).toBe("tv series");
    expect(() => entityClassOf("footwear")).toThrow(/--class: one of person/);
    expect(() => entityClassOf(undefined)).toThrow(/--class/);
  });
});

const apply = (db: DatabaseSync, statements: readonly string[]) => statements.forEach((statement) => db.exec(statement));

/** As wrangler applies a file: every statement or none. */
function applyAsOne(db: DatabaseSync, statements: readonly string[]): void {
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

const decisionOf = (db: DatabaseSync, id: number) => ({ ...(db.prepare("SELECT decision, reviewed_at, decision_note FROM entry_reviews WHERE id = ?").get(id) as { decision: string | null; reviewed_at: number | null; decision_note: string | null }) });

describe("a decision's note (--note)", () => {
  it("is the text trimmed, or none when not given", () => {
    expect(decisionNoteOf("  Chemical element.  ")).toBe("Chemical element.");
    expect(decisionNoteOf(undefined)).toBeNull();
  });

  it("refuses an empty note or one longer than the column takes", () => {
    expect(() => decisionNoteOf("   ")).toThrow(/--note/);
    expect(() => decisionNoteOf("x".repeat(ENTRY_REVIEW_NOTE_MAX + 1))).toThrow(/--note/);
    expect(decisionNoteOf("x".repeat(ENTRY_REVIEW_NOTE_MAX))).toHaveLength(ENTRY_REVIEW_NOTE_MAX);
  });
});
