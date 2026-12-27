import { kindIdOf, matchKey, NAME_KINDS, spellingsOf } from "@initle/core";
import { and, eq, kinds, names, nameSpellings } from "@initle/db";
import { describe, expect, it } from "vitest";
import { db, explain, orm } from "./helpers";

// The names index's tables take exactly what core's rules write, and refuse what they never would.
async function addName(wikidataId: number, name: string, fame: number): Promise<number> {
  const [row] = await orm.insert(names).values({ wikidata_id: wikidataId, name, fame }).returning({ id: names.id });
  const spellings = spellingsOf(name).map((s) => ({ initials: s.initials, match_key: s.matchKey, sound_key: s.soundKey, name_id: row!.id }));
  await orm.insert(nameSpellings).values(spellings);
  return row!.id;
}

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

  it("keeps each spelling as written and the name's details for the reveal, all optional", async () => {
    const details = { description: "Bishop and theologian (354–430)", kind_id: kindIdOf("person"), year: 354, country: "DZ" };
    const [row] = await orm.insert(names).values({ wikidata_id: 8023, name: "Augustine of Hippo", fame: 9, ...details }).returning({ id: names.id });
    await orm.insert(nameSpellings).values([
      { initials: "SA", match_key: "saintaugustine", sound_key: "SNTKSTN", name_id: row!.id, spelling: "Saint Augustine" },
      { initials: "AOH", match_key: "augustineofhippo", sound_key: "AKSTNFHP", name_id: row!.id },
    ]);
    const spellings = await orm.select({ spelling: nameSpellings.spelling }).from(nameSpellings).where(eq(nameSpellings.name_id, row!.id)).orderBy(nameSpellings.id);
    expect(spellings).toEqual([{ spelling: "Saint Augustine" }, { spelling: null }]);
    const columns = { description: names.description, kind_id: names.kind_id, year: names.year, country: names.country };
    expect(await orm.select(columns).from(names).where(eq(names.id, row!.id))).toEqual([details]);
    expect((await orm.insert(names).values({ wikidata_id: 8024, name: "Unknown", fame: 1 }).returning(columns))[0]).toEqual({ description: null, kind_id: null, year: null, country: null });
    await expect(db.prepare("INSERT INTO names (wikidata_id, name, fame, year) VALUES (8025, 'Plato', 1, -427)").run()).resolves.toBeTruthy();
    await expect(db.prepare("INSERT INTO names (wikidata_id, name, fame, description) VALUES (8027, 'X', 1, ' ')").run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("INSERT INTO names (wikidata_id, name, fame, kind_id) VALUES (8027, 'X', 1, 99)").run()).rejects.toThrow(/FOREIGN KEY/);
    await expect(db.prepare("INSERT INTO name_spellings (initials, match_key, name_id, sound_key, spelling) VALUES ('X', 'x', ?, 'X', '')").bind(row!.id).run()).rejects.toThrow(/CHECK/);
    for (const country of ["USA", "us", "U"]) await expect(db.prepare("INSERT INTO names (wikidata_id, name, fame, country) VALUES (8026, 'X', 1, ?)").bind(country).run(), country).rejects.toThrow(/CHECK/);
  });
});

describe("kinds", () => {
  it("are core's NAME_KINDS, with the same ids", async () => {
    expect(await orm.select({ id: kinds.id, name: kinds.name }).from(kinds).orderBy(kinds.id)).toEqual(NAME_KINDS.map((kind) => ({ id: kind.id, name: kind.name })));
  });

  it("can't lose a kind a name has", async () => {
    await orm.insert(names).values({ wikidata_id: 8030, name: "Plato", fame: 1, kind_id: kindIdOf("person") });
    await expect(db.prepare("DELETE FROM kinds WHERE id = ?").bind(kindIdOf("person")).run()).rejects.toThrow(/FOREIGN KEY/);
  });
});
