import { describe, expect, it } from "vitest";
import { KIND_CLASSES, kindOf, NameKind } from "../src/names/name-kinds";

// Each class's kinds as readFacts finds them: the indexes in KIND_CLASSES of the kinds whose classes it falls under.
const fitsOf = (...classIds: string[]) => classIds.map((id) => KIND_CLASSES.flatMap((k, index) => (k.classes.includes(id) ? [index] : [])));

describe("a name's kind", () => {
  it("is the kind of its class", () => {
    expect(kindOf(fitsOf("Q5"))).toBe(NameKind.Person);
    expect(kindOf(fitsOf("Q11424"))).toBe(NameKind.Film);
    expect(kindOf(fitsOf("Q5398426"))).toBe(NameKind.TvSeries);
    expect(kindOf(fitsOf("Q134556"))).toBe(NameKind.Song);
    expect(kindOf(fitsOf("Q7889"))).toBe(NameKind.VideoGame);
    expect(kindOf(fitsOf("Q2221906"))).toBe(NameKind.Place);
  });

  it("is the most specific kind it fits: a band before a company, a country or a city before a place", () => {
    expect(kindOf(fitsOf("Q4830453", "Q215380"))).toBe(NameKind.Band);
    expect(kindOf(fitsOf("Q56061", "Q6256"))).toBe(NameKind.Country);
    expect(kindOf(fitsOf("Q56061", "Q515"))).toBe(NameKind.City);
    expect(kindOf(fitsOf("Q1656682", "Q11424"))).toBe(NameKind.Film);
  });

  it("is other when it fits none", () => {
    expect(kindOf([])).toBe(NameKind.Other);
  });

  it("names every kind but other in the table, once", () => {
    const kinds = KIND_CLASSES.map((k) => k.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(new Set([...kinds, NameKind.Other])).toEqual(new Set(Object.values(NameKind)));
  });
});
