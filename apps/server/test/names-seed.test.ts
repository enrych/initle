import { spellingsOf } from "@initle/core";
import { entities, entityAliases, eq, initials } from "@initle/db";
import { beforeAll, describe, expect, it } from "vitest";
import { db, loadNamesSeed, orm } from "./helpers";

// The committed seed (seeds/names.sql) must stay what the rules make: this fails when core's rules change and the seed
// isn't written again (`pnpm --filter @initle/import run names seed <batch>`).
describe("the names seed", () => {
  beforeAll(loadNamesSeed);

  // The import leaves out a one-word alias that is an ordinary word better known than the entity (the moon Titan's
  // "titan"), so only the longer ones are sure to be there; every entity keeps at least one.
  it("has every entity's label aliases of more than one word, as the rules make them, and at least one alias", async () => {
    // A spelling of its initials alone ("S.H.I.E.L.D." spelt "shield") is never written: typing a round's initials mustn't score.
    const isInitialsAlone = (s: { initials: string; matchKey: string }) => s.matchKey === s.initials.toLowerCase();
    const seeded = await orm.select({ id: entities.id, label: entities.label }).from(entities);
    const rows = await orm
      .select({ entity_id: entityAliases.entity_id, initials: initials.initials, match_key: entityAliases.match_key })
      .from(entityAliases)
      .innerJoin(initials, eq(initials.id, entityAliases.initials_id));
    const aliasesByEntity = new Set(rows.map((row) => `${row.entity_id}:${row.initials}:${row.match_key}`));
    expect(seeded.length).toBeGreaterThan(1000);
    const missing = seeded.flatMap((e) =>
      spellingsOf(e.label)
        .filter((s) => s.initials.length > 1 && !isInitialsAlone(s) && !aliasesByEntity.has(`${e.id}:${s.initials}:${s.matchKey}`))
        .map((s) => `${e.label} ${s.initials}:${s.matchKey}`),
    );
    expect(missing).toEqual([]);
    const entitiesWithAliases = new Set(rows.map((row) => row.entity_id));
    expect(seeded.filter((e) => !entitiesWithAliases.has(e.id)).map((e) => e.label)).toEqual([]);
  });

  it("has each alias's key as the rules make it from its text", async () => {
    const rows = await orm.select({ alias: entityAliases.alias, initials: initials.initials, match_key: entityAliases.match_key }).from(entityAliases).innerJoin(initials, eq(initials.id, entityAliases.initials_id));
    const unmade = rows.filter((row) => !spellingsOf(row.alias).some((s) => s.initials === row.initials && s.matchKey === row.match_key));
    expect(unmade).toEqual([]);
  });

  it("ends with every initials' well-known count recounted, so a dev database's draw finds playable initials", async () => {
    const counts = await db
      .prepare(
        `SELECT COUNT(*) AS wrong, (SELECT COUNT(*) FROM initials WHERE well_known_count > 0) AS counted FROM initials i
         WHERE i.well_known_count <> (SELECT COUNT(DISTINCT a.entity_id) FROM live_entity_aliases a JOIN entities e ON e.id = a.entity_id
           WHERE a.initials_id = i.id AND e.wikipedia_views >= (SELECT value ->> '$' FROM settings WHERE name = 'well_known_min_views'))`,
      )
      .first<{ wrong: number; counted: number }>();
    expect(counts).toEqual({ wrong: 0, counted: expect.any(Number) });
    expect(counts!.counted).toBeGreaterThan(0);
  });

  it("is all the import's, live", async () => {
    const rows = await orm.select({ source: entities.source, deleted_at: entities.deleted_at }).from(entities);
    expect(rows.filter((row) => row.source !== "wikidata" || row.deleted_at !== null)).toEqual([]);
  });
});
