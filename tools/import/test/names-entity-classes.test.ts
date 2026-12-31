import { describe, expect, it } from "vitest";
import { ENTITY_CLASS_WIKIDATA_CLASSES, ENTITY_CLASSES, entityClassOf, OTHER_ENTITY_CLASS } from "../src/names/entity-classes";

// Each Wikidata class's fits as readEntityClasses finds them: the indexes in ENTITY_CLASS_WIKIDATA_CLASSES of the
// groups whose Wikidata classes it falls under.
const fitsOf = (...wikidataClassIds: string[]) =>
  wikidataClassIds.map((id) => ENTITY_CLASS_WIKIDATA_CLASSES.flatMap((group, index) => ((group.wikidataClasses as readonly string[]).includes(id) ? [index] : [])));

describe("an entity's class", () => {
  it("is the entity class of its Wikidata class", () => {
    expect(entityClassOf(fitsOf("Q5"))).toBe("person");
    expect(entityClassOf(fitsOf("Q11424"))).toBe("film");
    expect(entityClassOf(fitsOf("Q5398426"))).toBe("tv series");
    expect(entityClassOf(fitsOf("Q134556"))).toBe("song");
    expect(entityClassOf(fitsOf("Q7889"))).toBe("video game");
    expect(entityClassOf(fitsOf("Q2221906"))).toBe("place");
  });

  it("is the most specific one it fits: a band before a company, a country or a city before a place", () => {
    expect(entityClassOf(fitsOf("Q4830453", "Q215380"))).toBe("band");
    expect(entityClassOf(fitsOf("Q56061", "Q6256"))).toBe("country");
    expect(entityClassOf(fitsOf("Q56061", "Q515"))).toBe("city");
    expect(entityClassOf(fitsOf("Q1656682", "Q11424"))).toBe("film");
    expect(entityClassOf(fitsOf("Q47461344", "Q7397"))).toBe("software");
    expect(entityClassOf(fitsOf("Q47461344", "Q35127"))).toBe("website");
    expect(entityClassOf(fitsOf("Q4830453", "Q486972"))).toBe("city");
  });

  it("is other when it fits none", () => {
    expect(entityClassOf([])).toBe(OTHER_ENTITY_CLASS);
  });

  it("is one of the entity classes written, each once", () => {
    expect(new Set(ENTITY_CLASSES).size).toBe(ENTITY_CLASSES.length);
    expect(ENTITY_CLASSES).toContain(OTHER_ENTITY_CLASS);
  });
});
