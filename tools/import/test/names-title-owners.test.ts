import { spellingsOf } from "@initle/core";
import { describe, expect, it } from "vitest";
import type { EntityClass } from "../src/names/entity-classes";
import type { IndexedEntity } from "../src/names/indexed-entity";
import { withoutOthersTitles } from "../src/names/title-owners";

const nameOf = (wikidataId: number, label: string, wikipediaViews: number, alternateNames: string[] = [], entityClass: EntityClass = "other"): IndexedEntity => ({
  wikidataId,
  label,
  description: null,
  entityClass,
  wikipediaViews,
  aliases: [label, ...alternateNames].flatMap((text) => spellingsOf(text).map((spelling) => ({ ...spelling, alias: text }))),
});

const keysOf = (entity: IndexedEntity) => entity.aliases.map((s) => s.matchKey);

describe("a name's primary title", () => {
  it("is never another name's alias, however well known that name: South America isn't South Park", () => {
    const southPark = nameOf(16538, "South Park", 1_251_444, ["South America", "SP"]);
    const southAmerica = nameOf(18, "South America", 1_153_272);
    const { entities: names, taken } = withoutOthersTitles([southPark, southAmerica], new Set([16538, 18]));
    expect(keysOf(names[0]!)).toEqual(["southpark", "sp"]);
    expect(keysOf(names[1]!)).toEqual(["southamerica"]);
    expect(taken).toEqual(["southamerica (South Park)"]);
  });

  it("takes nothing when the article isn't at that title: Messi (film) leaves Lionel Messi his 'Messi'", () => {
    const lionel = nameOf(615, "Lionel Messi", 5_000_000, ["Messi"]);
    const film = nameOf(17_000_001, "Messi", 20_000);
    const { entities: names } = withoutOthersTitles([lionel, film], new Set([615]));
    expect(keysOf(names[0]!)).toEqual(["lionelmessi", "messi"]);
  });

  it("takes nothing from a name's own title or short name: Paris, Texas keeps 'paris'", () => {
    const paris = nameOf(90, "Paris", 1_762_764);
    const texas = nameOf(830149, "Paris, Texas", 128_742, ["Paris"], "city");
    const { entities: names, taken } = withoutOthersTitles([paris, texas], new Set([90, 830149]));
    expect(keysOf(names[1]!)).toEqual(["paristexas", "paris"]);
    expect(taken).toEqual([]);
  });

  it("leaves out a name left with no spelling: a 1932 film Paradise whose only spelling is another name's title", () => {
    const film = nameOf(3895027, "Paradise", 414, ["Big Fun"]);
    const filmWithAliasOnly = { ...film, aliases: film.aliases.filter((s) => s.alias !== film.label) };
    const bigFun = nameOf(7134212, "Big Fun", 6_072);
    const { entities: names, entitiesLeftOut } = withoutOthersTitles([filmWithAliasOnly, bigFun], new Set([7134212]));
    expect(names.map((n) => n.wikidataId)).toEqual([7134212]);
    expect(entitiesLeftOut).toBe(1);
  });
});
