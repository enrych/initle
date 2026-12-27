import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type BuiltName, sqlStep } from "../src/names/build";
import { indexName } from "../src/names/indexed-name";

const NO_RULES = { words: { common: new Map(), meanings: new Map() }, denied: new Map(), allowedWords: new Map(), tickers: new Map() };

describe("the sql step", () => {
  it("writes a build's SQL files again from its names, and forgets what was applied", async () => {
    const dir = await mkdtemp(join(tmpdir(), "names-sql-step-"));
    const details = { description: "Bishop and theologian", kind: "person" as const, year: 354, country: "DZ" };
    const source = { wikidataId: 8018, title: "Augustine of Hippo", details, label: null, aliases: [], mainRedirect: null, fame: 9, redirectViews: new Map() };
    const name: BuiltName = { ...indexName(source, NO_RULES)!.kept!, classes: [0] };
    await writeFile(join(dir, "names.jsonl.gz"), gzipSync(`${JSON.stringify(name)}\n`));
    await writeFile(join(dir, "names-001.sql"), "-- an older schema's SQL\n");
    await writeFile(join(dir, "applied-local.txt"), "names-001.sql\n");
    await sqlStep(dir);
    expect((await readdir(dir)).sort()).toEqual(["names-001.sql", "names.jsonl.gz"]);
    expect(await readFile(join(dir, "names-001.sql"), "utf8")).toContain("kind_id");
  });
});
