import { describe, expect, it } from "vitest";
import { displayNameOf, indexName } from "../src/names/indexed-name";
import { namesSql } from "../src/names/names-sql";

const D1_STATEMENT_BYTES = 100_000;

describe("names SQL", () => {
  it("keeps every statement under D1's 100 KB, however many spellings a name has", () => {
    const alternates = Array.from({ length: 3000 }, (_, i) => `Alternate Name Number ${String.fromCharCode(65 + (i % 26))}${"x".repeat(i % 40)} ${i.toString(36).replace(/[0-9]/g, "q")}`);
    const name = indexName(30, "United States", alternates, 1)!;
    const statements = namesSql([name]);
    for (const statement of statements) expect(Buffer.byteLength(statement)).toBeLessThan(D1_STATEMENT_BYTES);
    expect(statements.length).toBeGreaterThan(3);
    expect(statements.join("\n").match(/\('[A-Z]+', '[a-z]+', 30, '[A-Z0-9]*'\)/g)?.length).toBe(name.spellings.length);
  });

  it("upserts a name by its Wikidata item and replaces its spellings, so a file can be applied again", () => {
    const [upsert, deleteSpellings, insert] = namesSql([indexName(42, "Douglas Adams", [], 7)!]);
    expect(upsert).toBe("INSERT INTO names (wikidata_id, name, fame) VALUES (42, 'Douglas Adams', 7) ON CONFLICT (wikidata_id) DO UPDATE SET name = excluded.name, fame = excluded.fame;");
    expect(deleteSpellings).toBe("DELETE FROM name_spellings WHERE name_id IN (SELECT id FROM names WHERE wikidata_id IN (42));");
    expect(insert).toBe(
      "INSERT INTO name_spellings (initials, match_key, name_id, sound_key, fame) SELECT v.column1, v.column2, n.id, v.column4, n.fame FROM (VALUES ('DA', 'douglasadams', 42, 'TKLSTMS')) v JOIN names n ON n.wikidata_id = v.column3;",
    );
  });
});

describe("indexName", () => {
  it("shows a title without its disambiguation", () => {
    expect(displayNameOf("Thriller_(album)")).toBe("Thriller");
    expect(displayNameOf("(I Can't Get No) Satisfaction")).toBe("(I Can't Get No) Satisfaction");
  });

  it("leaves out a name with digits, even when an alternate name has none", () => {
    expect(indexName(1, "Blink-182", ["Blink"], 1)).toBeNull();
  });

  it("keeps each spelling once and drops alternate names with digits", () => {
    const name = indexName(8337, "Shah Rukh Khan", ["SRK", "Shahrukh Khan", "shah rukh khan", "SRK 2"], 1)!;
    expect(name.spellings.map((s) => `${s.initials}:${s.matchKey}`)).toEqual(["SRK:shahrukhkhan", "S:srk", "SK:shahrukhkhan"]);
  });
});
