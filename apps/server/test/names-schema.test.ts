import { kindIdOf, matchKey, NAME_KINDS } from "@initle/core";
import { and, eq, kinds, names, nameSpellings } from "@initle/db";
import { describe, expect, it } from "vitest";
import { addName, db, explain, orm } from "./helpers";

// The names index's tables take exactly what core's rules write, and refuse what they never would.
const findIn = (initials: string, typed: string) =>
  orm
    .select({ id: nameSpellings.name_id })
    .from(nameSpellings)
    .where(and(eq(nameSpellings.initials, initials), eq(nameSpellings.match_key, matchKey(typed))));

describe("the names index", () => {
  it("finds a hyphenated name typed any way, under each of its readings", async () => {
    const id = await addName(79037, "Spider-Man", 1000);
    for (const initials of ["S", "SM"])
      for (const typed of ["Spider-Man", "spider man", "Spiderman"]) expect(await findIn(initials, typed), `${typed} in ${initials}`).toEqual([{ id }]);
    expect(await findIn("SP", "spider man")).toEqual([]);
  });

  it("refuses initials and keys core never writes", async () => {
    const id = await addName(1, "Universe", 1);
    const insert = (initials: string, key: string) => db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key) VALUES (?, ?, ?, 'X')").bind(initials, key, id).run();
    await expect(insert("S M", "spiderman")).rejects.toThrow(/CHECK/);
    await expect(insert("s", "spider")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "3 idiots")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "spider man")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "")).rejects.toThrow(/CHECK/);
  });

  it("gives each spelling its own row id, and keeps a spelling once per name", async () => {
    const id = await addName(30, "United States", 1);
    const [row] = await orm.select({ id: nameSpellings.id }).from(nameSpellings).where(eq(nameSpellings.name_id, id));
    expect(row!.id).toBeGreaterThan(0);
    const again = db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key) VALUES ('US', 'unitedstates', ?, 'X')").bind(id).run();
    await expect(again).rejects.toThrow(/UNIQUE/);
  });

  it("keeps each spelling as written, and a name's description, never blank", async () => {
    const id = await addName(32, "Augustine of Hippo", 1, ["Saint Augustine"], { description: "Bishop and theologian (354–430)" });
    const rows = await orm.select({ initials: nameSpellings.initials, spelling: nameSpellings.spelling }).from(nameSpellings).where(eq(nameSpellings.name_id, id)).orderBy(nameSpellings.id);
    expect(rows).toEqual([
      { initials: "AOH", spelling: "Augustine of Hippo" },
      { initials: "SA", spelling: "Saint Augustine" },
    ]);
    const insertSpelling = (spelling: string) => db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key, spelling) VALUES ('B', 'blank', ?, 'X', ?)").bind(id, spelling).run();
    await expect(insertSpelling(" ")).rejects.toThrow(/CHECK/);
    await expect(db.prepare("UPDATE names SET description = ' ' WHERE id = ?").bind(id).run()).rejects.toThrow(/CHECK/);
  });

  it("keeps a name's kind from the kinds table, and its country as two capitals", async () => {
    const id = await addName(33, "Inception", 1, [], { kind: "film", year: 2010, country: "US" });
    const set = (column: string, value: unknown) => db.prepare(`UPDATE names SET ${column} = ? WHERE id = ?`).bind(value, id).run();
    await expect(set("kind_id", 99)).rejects.toThrow(/FOREIGN KEY/);
    await expect(set("country", "USA")).rejects.toThrow(/CHECK/);
    await expect(set("country", "us")).rejects.toThrow(/CHECK/);
    await set("year", -354);
  });

  it("keeps each spelling's fame beside its initials: never negative, and the best known read from an index", async () => {
    const id = await addName(31, "Ursa Major", 1);
    const insert = (fame: unknown) => db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key, fame) VALUES ('UM', 'ursamajor2', ?, 'X', ?)").bind(id, fame).run();
    await expect(insert(-1)).rejects.toThrow(/CHECK/);
    await expect(insert(null)).rejects.toThrow(/NOT NULL/);
    expect(await explain("SELECT name_id FROM name_spellings WHERE initials = ? ORDER BY fame DESC LIMIT 10")).toEqual(["SEARCH name_spellings USING COVERING INDEX name_spellings_fame (initials=?)"]);
    expect(await explain("SELECT DISTINCT match_key FROM name_spellings WHERE initials = ? AND sound_key = ? AND fame >= ?")).toEqual([
      "SEARCH name_spellings USING COVERING INDEX name_spellings_sound (initials=? AND sound_key=? AND fame>?)",
      "USE TEMP B-TREE FOR DISTINCT",
    ]);
  });

  it("keeps one row per Wikidata item, and deletes its spellings with it", async () => {
    const id = await addName(42, "Douglas Adams", 5);
    const insert = (wikidataId: unknown, fame: unknown) => db.prepare("INSERT INTO names (wikidata_id, name, fame) VALUES (?, 'Again', ?)").bind(wikidataId, fame).run();
    await expect(insert(42, 1)).rejects.toThrow(/UNIQUE/);
    await expect(insert("Q43", 1)).rejects.toThrow(/INTEGER/);
    await expect(insert(0, 1)).rejects.toThrow(/CHECK/);
    await expect(insert(43, null)).rejects.toThrow(/NOT NULL/);
    await orm.delete(names).where(eq(names.id, id));
    expect(await orm.select().from(nameSpellings).where(eq(nameSpellings.name_id, id))).toEqual([]);
  });
});

describe("kinds", () => {
  it("are core's NAME_KINDS, with the same ids", async () => {
    expect(await orm.select({ id: kinds.id, name: kinds.name }).from(kinds).orderBy(kinds.id)).toEqual(NAME_KINDS.map((kind) => ({ id: kind.id, name: kind.name })));
  });

  it("can't lose a kind a name has", async () => {
    await addName(8030, "Plato", 1, [], { kind: "person" });
    await expect(db.prepare("DELETE FROM kinds WHERE id = ?").bind(kindIdOf("person")).run()).rejects.toThrow(/FOREIGN KEY/);
  });
});
