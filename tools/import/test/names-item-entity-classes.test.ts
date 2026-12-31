import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OTHER_ENTITY_CLASS } from "../src/names/entity-classes";
import { entityClassSubclassesFile, readEntityClasses } from "../src/names/item-entity-classes";

const item = (id: number) => `<http://www.wikidata.org/entity/Q${id}>`;
const tsv = (header: string, rows: string[][]) => [header, ...rows.map((row) => row.join("\t"))].join("\n") + "\n";

// QLever's answers as fetch caches them: Obama and Augustine are humans, Titanic a film, 42 an instance of nothing
// the entity classes name.
async function cached(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "names-entity-classes-"));
  await writeFile(join(dir, "instances.tsv"), tsv("?item\t?class", [[item(76), item(5)], [item(44578), item(11424)], [item(8018), item(5)], [item(42), item(1)]]));
  await writeFile(entityClassSubclassesFile(dir), tsv("?root\t?class", [[item(5), item(5)], [item(11424), item(11424)]]));
  return dir;
}

describe("each item's entity class", () => {
  it("is the one its Wikidata classes fit, else other", async () => {
    const entityClasses = await readEntityClasses(await cached(), new Set([76, 8018, 44578, 42, 7]));
    expect(Object.fromEntries(entityClasses)).toEqual({ 76: "person", 8018: "person", 44578: "film", 42: OTHER_ENTITY_CLASS, 7: OTHER_ENTITY_CLASS });
  });
});
