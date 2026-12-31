import { matchKey, spellingsOf } from "@initle/core";
import { and, entities, entityAliases, entityClasses, eq, initials, liveEntityAliases } from "@initle/db";
import { beforeAll, describe, expect, it } from "vitest";
import { db, explain, orm } from "./helpers";

// Migration 0030's tables take exactly what the import and the review tool write, and refuse what they never would.
// The tests share one database, so each uses its own entities.
let classId: number;

beforeAll(async () => {
  const [row] = await orm.insert(entityClasses).values({ name: "person" }).returning({ id: entityClasses.id });
  classId = row!.id;
});

async function addEntity(wikidataId: number, label: string, views: number): Promise<number> {
  const [row] = await orm.insert(entities).values({ source: "wikidata", wikidata_id: wikidataId, label, class_id: classId, wikipedia_views: views }).returning({ id: entities.id });
  for (const spelling of spellingsOf(label)) await addAlias(row!.id, label, spelling.initials);
  return row!.id;
}

async function initialsId(text: string): Promise<number> {
  await orm.insert(initials).values({ initials: text }).onConflictDoNothing();
  return (await orm.select({ id: initials.id }).from(initials).where(eq(initials.initials, text)))[0]!.id;
}

async function addAlias(entityId: number, alias: string, initialsText: string, source: "wikidata" | "manual" = "wikidata"): Promise<number> {
  const values = { entity_id: entityId, alias, initials_id: await initialsId(initialsText), match_key: matchKey(alias), source };
  return (await orm.insert(entityAliases).values(values).returning({ id: entityAliases.id }))[0]!.id;
}

const liveIn = async (initialsText: string, typed: string) =>
  (
    await orm
      .select({ entityId: liveEntityAliases.entity_id })
      .from(liveEntityAliases)
      .innerJoin(initials, eq(initials.id, liveEntityAliases.initials_id))
      .where(and(eq(initials.initials, initialsText), eq(liveEntityAliases.match_key, matchKey(typed))))
  ).map((row) => row.entityId);

const trigramMatches = async (query: string) =>
  (await db.prepare("SELECT rowid AS id FROM entity_aliases_trigram WHERE entity_aliases_trigram MATCH ? ORDER BY rowid").bind(query).all<{ id: number }>()).results.map((row) => row.id);

const run = (query: string, ...binds: unknown[]) => db.prepare(query).bind(...binds).run();

describe("entities", () => {
  it("need a Wikidata item and views exactly when the import wrote them, and keep each item once", async () => {
    await addEntity(42, "Douglas Adams", 5);
    const insert = (source: string, wikidataId: unknown, views: unknown) =>
      run("INSERT INTO entities (source, wikidata_id, label, class_id, wikipedia_views) VALUES (?, ?, 'X', ?, ?)", source, wikidataId, classId, views);
    await expect(insert("wikidata", 42, 1)).rejects.toThrow(/UNIQUE/);
    await expect(insert("wikidata", null, 1)).rejects.toThrow(/CHECK/);
    await expect(insert("wikidata", 43, null)).rejects.toThrow(/CHECK/);
    await expect(insert("manual", 44, null)).rejects.toThrow(/CHECK/);
    await expect(insert("manual", null, 3)).rejects.toThrow(/CHECK/);
    await expect(insert("review", null, null)).rejects.toThrow(/CHECK/);
    await expect(insert("wikidata", 0, 1)).rejects.toThrow(/CHECK/);
    await expect(insert("wikidata", 45, -1)).rejects.toThrow(/CHECK/);
    await expect(insert("manual", null, null)).resolves.toBeTruthy();
    await expect(insert("manual", null, null)).resolves.toBeTruthy();
  });

  it("belong to an entity class, which can't go while one has it", async () => {
    await addEntity(43, "Trillian Astra", 5);
    await expect(run("INSERT INTO entities (source, label, class_id) VALUES ('manual', 'X', 999)")).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("DELETE FROM entity_classes WHERE id = ?", classId)).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("INSERT INTO entity_classes (name) VALUES ('person')")).rejects.toThrow(/UNIQUE/);
  });
});

describe("initials", () => {
  it("are each set once, capital letters only", async () => {
    await orm.insert(initials).values([{ initials: "SRK" }, { initials: "SM" }, { initials: "BA" }]);
    await expect(run("INSERT INTO initials (initials) VALUES ('SRK')")).rejects.toThrow(/UNIQUE/);
    for (const bad of ["srk", "S K", ""]) await expect(run("INSERT INTO initials (initials) VALUES (?)", bad), bad).rejects.toThrow(/CHECK/);
  });
});

describe("dailies", () => {
  it("hold one Daily per date, of initials that exist, which may be the Daily of several dates", async () => {
    const srkId = await initialsId("SRK");
    const addDaily = (date: unknown, initialsIdValue: unknown) => run("INSERT INTO dailies (daily_date, initials_id) VALUES (?, ?)", date, initialsIdValue);
    await addDaily("2027-01-01", srkId);
    await addDaily("2028-01-01", srkId);
    await expect(addDaily("2027-01-01", await initialsId("SM"))).rejects.toThrow(/UNIQUE|PRIMARY KEY/);
    for (const bad of ["1 Jan", "2027-1-1", null]) await expect(addDaily(bad, srkId), String(bad)).rejects.toThrow(/CHECK|NOT NULL/);
    await expect(addDaily("2029-01-01", 999_999_999)).rejects.toThrow(/FOREIGN KEY/);
    await expect(run("DELETE FROM initials WHERE id = ?", srkId)).rejects.toThrow(/FOREIGN KEY/);
  });
});

describe("entity aliases", () => {
  it("find a hyphenated name typed any way, under each of its readings", async () => {
    const id = await addEntity(79037, "Spider-Man", 1000);
    for (const initialsText of ["S", "SM"]) for (const typed of ["Spider-Man", "spider man", "Spiderman"]) expect(await liveIn(initialsText, typed), `${typed} in ${initialsText}`).toEqual([id]);
    expect(await liveIn("SP", "spider man")).toEqual([]);
  });

  it("refuse keys core never writes, and a spelling twice for one entity, removed or not", async () => {
    const id = await addEntity(30, "United States", 1);
    const usId = await initialsId("US");
    for (const key of ["united states", "3idiots", "", "United"]) await expect(run("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (?, 'X', ?, ?, 'manual')", id, usId, key), key).rejects.toThrow(/CHECK/);
    await run("UPDATE entity_aliases SET deleted_at = 1 WHERE entity_id = ?", id);
    await expect(run("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (?, 'United states', ?, 'unitedstates', 'manual')", id, usId)).rejects.toThrow(/UNIQUE/);
    await expect(run("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (?, 'X', ?, 'x', 'import')", id, usId)).rejects.toThrow(/CHECK/);
    await expect(run("INSERT INTO entity_aliases (entity_id, alias, initials_id, match_key, source) VALUES (?, ' ', ?, 'x', 'manual')", id, usId)).rejects.toThrow(/CHECK/);
  });

  it("are the target of a reference to an alias and its entity together", async () => {
    const id = await addEntity(3107, "Arthur Dent", 5);
    const other = await addEntity(3108, "Ford Prefect", 5);
    const [alias] = await orm.select({ id: entityAliases.id }).from(entityAliases).where(eq(entityAliases.entity_id, id));
    await run("CREATE TABLE answers (alias_id INTEGER NOT NULL, entity_id INTEGER NOT NULL, FOREIGN KEY (alias_id, entity_id) REFERENCES entity_aliases (id, entity_id))");
    await expect(run("INSERT INTO answers VALUES (?, ?)", alias!.id, id)).resolves.toBeTruthy();
    await expect(run("INSERT INTO answers VALUES (?, ?)", alias!.id, other)).rejects.toThrow(/FOREIGN KEY/);
    await run("DROP TABLE answers");
  });

  it("count only while neither the alias nor its entity is removed", async () => {
    const zaphod = await addEntity(3109, "Zaphod Beeblebrox", 5);
    const manual = await addAlias(zaphod, "Zaphod Beeble", "ZB", "manual");
    expect(await liveIn("ZB", "zaphod beeblebrox")).toEqual([zaphod]);
    expect(await liveIn("ZB", "zaphod beeble")).toEqual([zaphod]);
    await run("UPDATE entity_aliases SET deleted_at = 1 WHERE id = ?", manual);
    expect(await liveIn("ZB", "zaphod beeble")).toEqual([]);
    expect(await liveIn("ZB", "zaphod beeblebrox")).toEqual([zaphod]);
    await run("UPDATE entities SET deleted_at = 1 WHERE id = ?", zaphod);
    expect(await liveIn("ZB", "zaphod beeblebrox")).toEqual([]);
  });

  it("are checked exactly from the live-alias index", async () => {
    expect(await explain("SELECT entity_id FROM live_entity_aliases WHERE initials_id = ? AND match_key = ?")).toEqual([
      "SEARCH entity_aliases USING INDEX entity_aliases_live_match (initials_id=? AND match_key=?)",
      "SEARCH entities USING INTEGER PRIMARY KEY (rowid=?)",
    ]);
  });
});

describe("the trigram index", () => {
  it("finds aliases by any three letters of their key, and follows every insert, key change and delete", async () => {
    const id = await addEntity(8337, "Shah Rukh Khan", 9);
    const salman = await addEntity(8338, "Salman Khan", 9);
    const [shah] = await orm.select({ id: entityAliases.id }).from(entityAliases).where(eq(entityAliases.entity_id, id));
    const [sal] = await orm.select({ id: entityAliases.id }).from(entityAliases).where(eq(entityAliases.entity_id, salman));
    expect(await trigramMatches("khan")).toEqual([shah!.id, sal!.id]);
    expect(await trigramMatches("ruk")).toEqual([shah!.id]);
    await run("UPDATE entity_aliases SET match_key = 'salmaankhan' WHERE id = ?", sal!.id);
    expect(await trigramMatches("maan")).toEqual([sal!.id]);
    expect(await trigramMatches("lman")).toEqual([]);
    await run("DELETE FROM entity_aliases WHERE id = ?", shah!.id);
    expect(await trigramMatches("khan")).toEqual([sal!.id]);
    await expect(run("INSERT INTO entity_aliases_trigram (entity_aliases_trigram) VALUES ('integrity-check')")).resolves.toBeTruthy();
  });
});
