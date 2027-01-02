import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { recountInitialsSql, recountSliceSql } from "../src/initials/recount-sql";
import { addEntity, setWellKnownMinViews, wellKnownCount as countOf } from "./entity-rows";
import { migrated } from "./migrated-db";

const MIN_VIEWS = 100_000;

function withMinViews(): DatabaseSync {
  const db = migrated();
  setWellKnownMinViews(db, MIN_VIEWS);
  return db;
}

function addEntityWithViews(db: DatabaseSync, label: string, views: number, aliases: string[] = []): number {
  const id = addEntity(db, label, aliases);
  db.prepare("UPDATE entities SET wikipedia_views = ? WHERE id = ?").run(views, id);
  return id;
}

const lastInitialsId = (db: DatabaseSync) => (db.prepare("SELECT MAX(id) AS id FROM initials").get() as { id: number }).id;
const recountAll = (db: DatabaseSync) => db.prepare(recountSliceSql({ firstId: 1, lastId: lastInitialsId(db) })).run().changes;

describe("recounting initials' well-known entities", () => {
  it("counts the live entities of at least well_known_min_views views with a live alias under the initials", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    addEntityWithViews(db, "Tom Selleck", MIN_VIEWS + 1);
    addEntityWithViews(db, "Tilda Swinton", MIN_VIEWS - 1);
    recountAll(db);
    expect(countOf(db, "TS")).toBe(2);
  });

  it("leaves out a removed entity and a removed alias", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    const removedEntity = addEntityWithViews(db, "Tom Selleck", MIN_VIEWS);
    addEntityWithViews(db, "Tony Stark", MIN_VIEWS);
    db.prepare("UPDATE entities SET deleted_at = 1 WHERE id = ?").run(removedEntity);
    db.exec("UPDATE entity_aliases SET deleted_at = 1 WHERE alias = 'Tony Stark'");
    recountAll(db);
    expect(countOf(db, "TS")).toBe(1);
  });

  it("counts an entity once under initials it has several aliases under, and under each initials it has one", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS, ["Tay Swift", "T Swizzle", "Swifty"]);
    recountAll(db);
    expect([countOf(db, "TS"), countOf(db, "S")]).toEqual([1, 1]);
  });

  it("counts no entity added by hand: it has no views", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    db.exec("UPDATE entities SET source = 'manual', wikidata_id = NULL, wikipedia_views = NULL");
    recountAll(db);
    expect(countOf(db, "TS")).toBe(0);
  });

  it("brings a count down as well as up, with the setting as it is when it runs", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    addEntityWithViews(db, "Tom Selleck", MIN_VIEWS * 2);
    recountAll(db);
    setWellKnownMinViews(db, MIN_VIEWS * 2);
    recountAll(db);
    expect(countOf(db, "TS")).toBe(1);
  });

  it("writes only the initials whose count changed", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    addEntityWithViews(db, "Barack Obama", MIN_VIEWS);
    addEntityWithViews(db, "Nobody Known", 1);
    expect(recountAll(db)).toBe(2);
    addEntityWithViews(db, "Tom Selleck", MIN_VIEWS);
    expect(recountAll(db)).toBe(1);
    expect(recountAll(db)).toBe(0);
  });

  it("recounts only the initials it is given: a slice by id, or initials by text", () => {
    const db = withMinViews();
    addEntityWithViews(db, "Taylor Swift", MIN_VIEWS);
    addEntityWithViews(db, "Barack Obama", MIN_VIEWS);
    const tsId = (db.prepare("SELECT id FROM initials WHERE initials = 'TS'").get() as { id: number }).id;
    db.prepare(recountSliceSql({ firstId: tsId, lastId: tsId })).run();
    expect([countOf(db, "TS"), countOf(db, "BO")]).toEqual([1, 0]);
    db.prepare(recountInitialsSql(["BO", "XYZ"])).run();
    expect([countOf(db, "TS"), countOf(db, "BO")]).toEqual([1, 1]);
  });
});
