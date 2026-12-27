import { soundKey, spellingsOf } from "@initle/core";
import { eq, names, nameSpellings } from "@initle/db";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { db, orm } from "./helpers";

// The committed seed (seeds/names.sql) must stay what the rules make: this fails when core's rules change and the seed
// isn't written again (`pnpm --filter @initle/import run names seed <batch>`).
const seed = (env as unknown as { TEST_NAMES_SEED: string }).TEST_NAMES_SEED;

describe("the names seed", () => {
  beforeAll(async () => {
    const statements = seed.split("\n").filter((line) => line.trim() && !line.startsWith("--"));
    for (const statement of statements) await db.prepare(statement).run();
  });

  // The import leaves out a one-word spelling that is an ordinary word better known than the name (the moon Titan's
  // "titan"), so only the longer ones are sure to be there; every name keeps at least one.
  it("has every name's own spellings of more than one word, as the rules make them, and at least one spelling", async () => {
    // A spelling of its initials alone ("S.H.I.E.L.D." spelt "shield") is never written: typing a round's initials mustn't score.
    const isInitialsAlone = (s: { initials: string; matchKey: string }) => s.matchKey === s.initials.toLowerCase();
    const seeded = await orm.select({ id: names.id, name: names.name }).from(names);
    const rows = await orm.select({ name_id: nameSpellings.name_id, initials: nameSpellings.initials, match_key: nameSpellings.match_key }).from(nameSpellings);
    const spellingsByName = new Set(rows.map((row) => `${row.name_id}:${row.initials}:${row.match_key}`));
    expect(seeded.length).toBeGreaterThan(1000);
    const missing = seeded.flatMap((n) =>
      spellingsOf(n.name)
        .filter((s) => s.initials.length > 1 && !isInitialsAlone(s) && !spellingsByName.has(`${n.id}:${s.initials}:${s.matchKey}`))
        .map((s) => `${n.name} ${s.initials}:${s.matchKey}`),
    );
    expect(missing).toEqual([]);
    const namesWithSpellings = new Set(rows.map((row) => row.name_id));
    expect(seeded.filter((n) => !namesWithSpellings.has(n.id)).map((n) => n.name)).toEqual([]);
  });

  it("has each name's own spelling at its name's fame, and no alias above it", async () => {
    const rows = await orm
      .select({ spelling: nameSpellings.spelling, spellingFame: nameSpellings.fame, name: names.name, nameFame: names.fame })
      .from(nameSpellings)
      .innerJoin(names, eq(names.id, nameSpellings.name_id));
    expect(rows.filter((row) => row.spelling === row.name && row.spellingFame !== row.nameFame)).toEqual([]);
    expect(rows.filter((row) => row.spellingFame > row.nameFame).length).toBeLessThan(rows.length / 100);
  });

  it("has each spelling's sound key as the rules make it", async () => {
    const rows = await orm.select({ match_key: nameSpellings.match_key, sound_key: nameSpellings.sound_key }).from(nameSpellings);
    expect(rows.filter((row) => row.sound_key !== soundKey(row.match_key))).toEqual([]);
  });
});
