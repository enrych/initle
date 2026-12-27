import { describe, expect, it } from "vitest";
import { NAME_KINDS } from "@initle/core";
import { KIND_CLASSES, kindOf, OTHER_KIND } from "../src/names/name-kinds";

// Each class's kinds as readFacts finds them: the indexes in KIND_CLASSES of the kinds whose classes it falls under.
const fitsOf = (...classIds: string[]) => classIds.map((id) => KIND_CLASSES.flatMap((k, index) => (k.classes.includes(id) ? [index] : [])));

describe("a name's kind", () => {
  it("is the kind of its class", () => {
    expect(kindOf(fitsOf("Q5"))).toBe("person");
    expect(kindOf(fitsOf("Q11424"))).toBe("film");
    expect(kindOf(fitsOf("Q5398426"))).toBe("tv series");
    expect(kindOf(fitsOf("Q134556"))).toBe("song");
    expect(kindOf(fitsOf("Q7889"))).toBe("video game");
    expect(kindOf(fitsOf("Q2221906"))).toBe("place");
  });

  it("is the most specific kind it fits: a band before a company, a country or a city before a place", () => {
    expect(kindOf(fitsOf("Q4830453", "Q215380"))).toBe("band");
    expect(kindOf(fitsOf("Q56061", "Q6256"))).toBe("country");
    expect(kindOf(fitsOf("Q56061", "Q515"))).toBe("city");
    expect(kindOf(fitsOf("Q1656682", "Q11424"))).toBe("film");
    expect(kindOf(fitsOf("Q47461344", "Q7397"))).toBe("software");
    expect(kindOf(fitsOf("Q47461344", "Q35127"))).toBe("website");
    expect(kindOf(fitsOf("Q4830453", "Q486972"))).toBe("city");
  });

  it("is other when it fits none", () => {
    expect(kindOf([])).toBe(OTHER_KIND);
  });

  it("names every kind but other in the table, once", () => {
    const kinds = KIND_CLASSES.map((k) => k.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(new Set([...kinds, OTHER_KIND])).toEqual(new Set(NAME_KINDS.map((kind) => kind.name)));
  });
});
