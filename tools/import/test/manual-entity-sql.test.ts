import { describe, expect, it } from "vitest";
import { type NewEntity, entityClassOf, manualEntitySql } from "../src/entities/manual-entity-sql";
import { requireNewName } from "../src/entities/new-entity";
import { IMPORTED_VIEWS, addEntity, apply, applyAsOne, liveAliases, setWellKnownMinViews, wellKnownCount } from "./entity-rows";
import { migrated } from "./migrated-db";

const NESTASIA: Omit<NewEntity, "id"> = { label: "Nestasia", entityClass: "brand", description: "Indian home-decor brand" };

function withBrandClass() {
  const db = migrated();
  db.exec("INSERT INTO entity_classes (name) VALUES ('brand')");
  return db;
}

describe("adding an entity by hand", () => {
  it("adds a live manual entity whose label, its one alias, counts for its initials", () => {
    const db = withBrandClass();
    const nestasiaId = addEntity(db, "Nairobi") + 1;
    apply(db, manualEntitySql({ id: nestasiaId, ...NESTASIA }));
    expect(db.prepare("SELECT e.source, e.wikidata_id, e.label, e.description, c.name AS class, e.wikipedia_views FROM live_entities e JOIN entity_classes c ON c.id = e.class_id WHERE e.id = ?").get(nestasiaId)).toEqual({
      source: "manual",
      wikidata_id: null,
      label: "Nestasia",
      description: "Indian home-decor brand",
      class: "brand",
      wikipedia_views: null,
    });
    expect(liveAliases(db, "N")).toEqual([
      { entity_id: nestasiaId - 1, alias: "Nairobi", match_key: "nairobi", source: "wikidata" },
      { entity_id: nestasiaId, alias: "Nestasia", match_key: "nestasia", source: "manual" },
    ]);
  });

  it("counts under every initials reading of its label, as the import does", () => {
    const db = withBrandClass();
    apply(db, manualEntitySql({ id: 1, ...NESTASIA, label: "Spider-Man" }));
    expect(liveAliases(db, "S").map((row) => row.alias)).toEqual(["Spider-Man"]);
    expect(liveAliases(db, "SM").map((row) => row.alias)).toEqual(["Spider-Man"]);
  });

  it("applied again adds nothing more", () => {
    const db = withBrandClass();
    const statements = manualEntitySql({ id: 1, ...NESTASIA });
    apply(db, statements);
    apply(db, statements);
    expect(db.prepare("SELECT COUNT(*) AS n FROM entities").get()).toEqual({ n: 1 });
    expect(liveAliases(db, "N")).toHaveLength(1);
  });

  it("adds nothing when its label already counts under its initials", () => {
    const db = withBrandClass();
    const takenBy = addEntity(db, "Nestasia");
    apply(db, manualEntitySql({ id: takenBy + 1, ...NESTASIA }));
    expect(db.prepare("SELECT COUNT(*) AS n FROM entities").get()).toEqual({ n: 1 });
    expect(liveAliases(db, "N")).toEqual([{ entity_id: takenBy, alias: "Nestasia", match_key: "nestasia", source: "wikidata" }]);
  });

  it("adds no alias to another entity that took its id while its name was taken", () => {
    const db = withBrandClass();
    addEntity(db, "Nestasia");
    const takenId = addEntity(db, "Nairobi");
    apply(db, manualEntitySql({ id: takenId, ...NESTASIA }));
    expect(liveAliases(db, "N").map((row) => row.entity_id)).toEqual([takenId - 1, takenId]);
  });

  it("fails as a whole when its id was taken since it was read: no alias lands on the other entity", () => {
    const db = withBrandClass();
    const takenId = addEntity(db, "Nairobi");
    expect(() => applyAsOne(db, manualEntitySql({ id: takenId, ...NESTASIA }))).toThrow(/UNIQUE constraint failed: entities.id/);
    expect(liveAliases(db, "N").map((row) => row.alias)).toEqual(["Nairobi"]);
  });

  it("recounts the initials it adds to, in the same batch", () => {
    const db = withBrandClass();
    setWellKnownMinViews(db, IMPORTED_VIEWS);
    const nairobiId = addEntity(db, "Nairobi");
    apply(db, manualEntitySql({ id: nairobiId + 1, ...NESTASIA }));
    // Nairobi was never counted; the entity added by hand, with no views, never is.
    expect(wellKnownCount(db, "N")).toBe(1);
  });

  it("refuses a label with no initials", () => {
    expect(() => manualEntitySql({ id: 1, ...NESTASIA, label: "7 Eleven" })).toThrow(/has no initials/);
  });
});

describe("a name that already counts", () => {
  it("is refused, saying which entity it counts as", () => {
    expect(() => requireNewName("Nestasia", [{ id: 42, label: "Nestasia", initials: "N" }])).toThrow('"Nestasia" already counts under N as entity 42 ("Nestasia").');
    expect(() => requireNewName("Nestasia", [])).not.toThrow();
  });
});

describe("a new entity's class (--class)", () => {
  it("is one of the entity classes, or refused", () => {
    expect(entityClassOf("tv series")).toBe("tv series");
    expect(() => entityClassOf("footwear")).toThrow(/--class: one of person/);
    expect(() => entityClassOf(undefined)).toThrow(/--class/);
  });
});
