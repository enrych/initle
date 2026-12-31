import { describe, expect, it } from "vitest";
import { canBeTypo, correctionOf, editsBetween, matchKey, maxTypoEdits } from "../src";

const candidate = (name: string, wikipediaViews: number | null = 1_000) => ({ matchKey: matchKey(name), wikipediaViews, name });

describe("editsBetween", () => {
  it("counts a letter dropped, added or replaced, and two neighbours swapped, as one edit each", () => {
    expect(editsBetween("pattinson", "patinson")).toBe(1);
    expect(editsBetween("patinson", "pattinson")).toBe(1);
    expect(editsBetween("pattinson", "pettinson")).toBe(1);
    expect(editsBetween("pattinson", "pattinosn")).toBe(1);
    expect(editsBetween("pattinson", "pattinson")).toBe(0);
    expect(editsBetween("schwarzenegger", "shwarzeneger")).toBe(2);
  });

  it("counts exactly up to a most, and past it says only that it is more", () => {
    const pairs = [["pattinson", "pattinosn"], ["schwarzenegger", "shwarzeneger"], ["stallone", "stlaone"], ["maria", "dunes"], ["abcdef", "badcfe"], ["paris", "parisian"]];
    for (const [from, to] of pairs) {
      const edits = editsBetween(from!, to!);
      for (const max of [0, 1, 2, 3]) {
        const bounded = editsBetween(from!, to!, max);
        if (edits <= max) expect(bounded, `${from} ${to} ${max}`).toBe(edits);
        else expect(bounded, `${from} ${to} ${max}`).toBeGreaterThan(max);
      }
    }
  });
});

describe("a typo's length", () => {
  it("is corrected only from 5 to 40 letters", () => {
    expect(canBeTypo("dune")).toBe(false);
    expect(canBeTypo("dunes")).toBe(true);
    expect(canBeTypo("a".repeat(40))).toBe(true);
    expect(canBeTypo("a".repeat(41))).toBe(false);
  });

  it("may be one edit off under 10 letters, two from 10 on", () => {
    expect(maxTypoEdits("stalone")).toBe(1);
    expect(maxTypoEdits("shwarzeneger")).toBe(2);
  });
});

describe("correctionOf", () => {
  it("offers the closest alias", () => {
    const pattinson = candidate("Robert Pattinson");
    expect(correctionOf(matchKey("Robert Patinson"), [pattinson, candidate("Robert Plant")])).toBe(pattinson);
  });

  it("offers nothing past the edits the typed length allows", () => {
    expect(correctionOf("stlaone", [candidate("Stallone")])).toBeNull();
    expect(correctionOf("shwarzeneger", [candidate("Schwarzenegger")])?.name).toBe("Schwarzenegger");
  });

  it("offers nothing when two different spellings are as close", () => {
    expect(correctionOf("marya", [candidate("Maria"), candidate("Marta")])).toBeNull();
  });

  it("offers the best-known entity of a spelling several share", () => {
    const city = candidate("Paris", 9_000_000);
    expect(correctionOf("pariss", [candidate("Paris", 20_000), city, candidate("Paris", null)])).toBe(city);
  });

  it("never completes an unfinished name, nor reaches a name shorter than 5 letters", () => {
    expect(correctionOf("stallon", [candidate("Stallone")])).toBeNull();
    expect(correctionOf("dunes", [candidate("Dune")])).toBeNull();
  });

  it("is nothing for no candidates, or the entry itself", () => {
    expect(correctionOf("stallone", [])).toBeNull();
    expect(correctionOf("stallone", [candidate("Stallone")])).toBeNull();
  });
});
