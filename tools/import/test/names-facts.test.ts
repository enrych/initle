import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NameKind } from "../src/names/name-kinds";
import { ITEM_PARTS } from "../src/names/wikidata-classes";
import { factsFile, kindSubclassesFile, readFacts } from "../src/names/wikidata-facts";

const item = (id: number) => `<http://www.wikidata.org/entity/Q${id}>`;
const property = (id: string) => `<http://www.wikidata.org/prop/direct/${id}>`;
const date = (text: string) => `"${text}T00:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>`;
const tsv = (header: string, rows: string[][]) => [header, ...rows.map((row) => row.join("\t"))].join("\n") + "\n";

// QLever's answers as fetch caches them: Obama (a human, born 1961, a US citizen), Augustine (born 354, two
// citizenships), Plato (born 428 BC), Titanic (a film of 1997, released in several years, from the US and elsewhere).
async function cached(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "names-facts-"));
  await writeFile(join(dir, "instances.tsv"), tsv("?item\t?class", [[item(76), item(5)], [item(44578), item(11424)], [item(8018), item(5)], [item(859), item(5)]]));
  await writeFile(kindSubclassesFile(dir), tsv("?root\t?class", [[item(5), item(5)], [item(11424), item(11424)]]));
  const rows = [
    [item(76), property("P569"), date("1961-08-04")],
    [item(76), property("P27"), '"US"'],
    [item(8018), property("P569"), date("0354-11-13")],
    [item(8018), property("P27"), '"IT"'],
    [item(8018), property("P27"), '"DZ"'],
    [item(859), property("P569"), date("-0427-01-01")],
    [item(44578), property("P577"), date("1998-01-01")],
    [item(44578), property("P577"), date("1997-11-01")],
    [item(44578), property("P571"), date("1995-01-01")],
    [item(44578), property("P17"), '"GB"'],
    [item(44578), property("P495"), '"US"'],
  ];
  for (const part of ITEM_PARTS) await writeFile(factsFile(dir, part), tsv("?item\t?property\t?value", part.number === 1 ? rows : []));
  return dir;
}

describe("a name's facts from Wikidata", () => {
  it("are its kind, the year of the first property it has (the earliest value) and the country of the first", async () => {
    const facts = await readFacts(await cached(), new Set([76, 8018, 859, 44578, 42]));
    expect(facts.get(76)).toEqual({ kind: NameKind.Person, year: 1961, country: "US" });
    expect(facts.get(8018)).toEqual({ kind: NameKind.Person, year: 354, country: "DZ" });
    expect(facts.get(859)).toEqual({ kind: NameKind.Person, year: -427, country: null });
    expect(facts.get(44578)).toEqual({ kind: NameKind.Film, year: 1997, country: "US" });
    expect(facts.get(42)).toEqual({ kind: NameKind.Other, year: null, country: null });
  });
});
