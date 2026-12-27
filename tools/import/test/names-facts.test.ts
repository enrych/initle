import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OTHER_KIND } from "../src/names/name-kinds";
import { factsFile, kindSubclassesFile, readFacts } from "../src/names/wikidata-facts";

const item = (id: number) => `<http://www.wikidata.org/entity/Q${id}>`;
const date = (text: string) => `${text}T00:00:00Z`;
const tsv = (header: string, rows: string[][]) => [header, ...rows.map((row) => row.join("\t"))].join("\n") + "\n";

// QLever's answers as fetch caches them: Obama (a human, born 1961, a US citizen), Augustine (born 354, two
// citizenships), Plato (born 428 BC), Titanic (a film of 1997, released in several years, from the US and elsewhere).
async function cached(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "names-facts-"));
  await writeFile(join(dir, "instances.tsv"), tsv("?item\t?class", [[item(76), item(5)], [item(44578), item(11424)], [item(8018), item(5)], [item(859), item(5)]]));
  await writeFile(kindSubclassesFile(dir), tsv("?root\t?class", [[item(5), item(5)], [item(11424), item(11424)]]));
  const rows: Record<string, string[][]> = {
    P569: [
      [item(76), date("1961-08-04")],
      [item(8018), date("0354-11-13")],
      [item(859), date("-0427-01-01")],
    ],
    P577: [
      [item(44578), date("1998-01-01")],
      [item(44578), date("1997-11-01")],
    ],
    P571: [[item(44578), date("1995-01-01")]],
    P580: [[item(42), "<http://www.wikidata.org/.well-known/genid/dfd213bdb9d9747d6eaf79adf8193b30>"]],
    P27: [
      [item(76), '"US"'],
      [item(8018), '"IT"'],
      [item(8018), '"DZ"'],
    ],
    P17: [[item(44578), '"GB"']],
    P495: [[item(44578), '"US"']],
  };
  for (const [property, propertyRows] of Object.entries(rows)) await writeFile(factsFile(dir, property), tsv("?item\t?value", propertyRows));
  return dir;
}

describe("a name's facts from Wikidata", () => {
  it("are its kind, the year of the first property it has (the earliest value) and the country of the first", async () => {
    const facts = await readFacts(await cached(), new Set([76, 8018, 859, 44578, 42]));
    expect(facts.get(76)).toEqual({ kind: "person", year: 1961, country: "US" });
    expect(facts.get(8018)).toEqual({ kind: "person", year: 354, country: "DZ" });
    expect(facts.get(859)).toEqual({ kind: "person", year: -427, country: null });
    expect(facts.get(44578)).toEqual({ kind: "film", year: 1997, country: "US" });
    expect(facts.get(42)).toEqual({ kind: OTHER_KIND, year: null, country: null });
  });
});
