import { matchKey, nameSpellings } from "@initle/core";
import { and, eq, names, nameSpellings as spellingsTable } from "@initle/db";
import { describe, expect, it } from "vitest";
import { db, orm } from "./helpers";

// The names index's tables (#189) take exactly what core's rules write, and refuse what they never would.
async function addName(wikidataId: string, name: string, fame: number): Promise<number> {
  const [row] = await orm.insert(names).values({ wikidata_id: wikidataId, name, fame }).returning({ id: names.id });
  const spellings = nameSpellings(name).map((s) => ({ initials: s.initials, match_key: s.matchKey, sound_key: s.soundKey, name_id: row!.id }));
  await orm.insert(spellingsTable).values(spellings);
  return row!.id;
}

const findIn = (initials: string, typed: string) =>
  orm
    .select({ id: spellingsTable.name_id })
    .from(spellingsTable)
    .where(and(eq(spellingsTable.initials, initials), eq(spellingsTable.match_key, matchKey(typed))));

describe("the names index", () => {
  it("finds a hyphenated name typed any way, under each of its readings", async () => {
    const id = await addName("Q79037", "Spider-Man", 1000);
    for (const initials of ["S", "SM"])
      for (const typed of ["Spider-Man", "spider man", "Spiderman"]) expect(await findIn(initials, typed), `${typed} in ${initials}`).toEqual([{ id }]);
    expect(await findIn("SP", "spider man")).toEqual([]);
  });

  it("refuses initials and keys core never writes", async () => {
    const id = await addName("Q1", "Universe", 1);
    const insert = (initials: string, key: string) => db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key) VALUES (?, ?, ?, 'X')").bind(initials, key, id).run();
    await expect(insert("S M", "spiderman")).rejects.toThrow(/CHECK/);
    await expect(insert("s", "spider")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "3 idiots")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "spider man")).rejects.toThrow(/CHECK/);
    await expect(insert("S", "")).rejects.toThrow(/CHECK/);
  });

  it("gives each spelling its own row id, and keeps a spelling once per name", async () => {
    const id = await addName("Q30", "United States", 1);
    const [row] = await orm.select({ id: spellingsTable.id }).from(spellingsTable).where(eq(spellingsTable.name_id, id));
    expect(row!.id).toBeGreaterThan(0);
    const again = db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key) VALUES ('US', 'unitedstates', ?, 'X')").bind(id).run();
    await expect(again).rejects.toThrow(/UNIQUE/);
  });

  it("keeps one row per Wikidata item, and deletes its spellings with it", async () => {
    const id = await addName("Q42", "Douglas Adams", 5);
    await expect(db.prepare("INSERT INTO names (wikidata_id, name) VALUES ('Q42', 'Again')").run()).rejects.toThrow(/UNIQUE/);
    await expect(db.prepare("INSERT INTO names (wikidata_id, name) VALUES ('42', 'No Q')").run()).rejects.toThrow(/CHECK/);
    await orm.delete(names).where(eq(names.id, id));
    expect(await orm.select().from(spellingsTable).where(eq(spellingsTable.name_id, id))).toEqual([]);
  });
});
