import { soundKey, spellingsOf } from "@initle/core";
import { eq, gt, names, nameSpellings, ne } from "@initle/db";
import { beforeAll, describe, expect, it } from "vitest";
import { loadNamesSeed, orm } from "./helpers";

// The committed seed (seeds/names.sql) must stay what the rules make: this fails when core's rules change and the seed
// isn't written again (`pnpm --filter @initle/import run names seed`).
describe("the names seed", () => {
  beforeAll(loadNamesSeed);

  it("has every name's own spellings, as the rules make them", async () => {
    const seeded = await orm.select({ id: names.id, name: names.name }).from(names);
    const rows = await orm.select({ name_id: nameSpellings.name_id, initials: nameSpellings.initials, match_key: nameSpellings.match_key }).from(nameSpellings);
    const spellingsByName = new Set(rows.map((row) => `${row.name_id}:${row.initials}:${row.match_key}`));
    expect(seeded.length).toBeGreaterThan(1000);
    const missing = seeded.flatMap((n) => spellingsOf(n.name).filter((s) => !spellingsByName.has(`${n.id}:${s.initials}:${s.matchKey}`)).map((s) => `${n.name} ${s.initials}:${s.matchKey}`));
    expect(missing).toEqual([]);
  });

  it("has each spelling's fame as its name's: the import owns the copy the server's index reads", async () => {
    const stale = await orm.select({ id: nameSpellings.id }).from(nameSpellings).innerJoin(names, eq(names.id, nameSpellings.name_id)).where(ne(nameSpellings.fame, names.fame));
    expect(stale).toEqual([]);
    expect(await orm.select({ id: nameSpellings.id }).from(nameSpellings).where(gt(nameSpellings.fame, 0)).limit(1)).toHaveLength(1);
  });

  it("has each spelling's sound key as the rules make it", async () => {
    const rows = await orm.select({ match_key: nameSpellings.match_key, sound_key: nameSpellings.sound_key }).from(nameSpellings);
    expect(rows.filter((row) => row.sound_key !== soundKey(row.match_key))).toEqual([]);
  });
});
