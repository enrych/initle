import { initialsReadings } from "@initle/core";
import { describe, expect, it } from "vitest";
import { WORKED_EXAMPLES } from "../src/shared/game/HowToPlay";

const COUNTED = WORKED_EXAMPLES.flatMap(({ initials, entries }) => entries.filter((entry) => entry.counts).map(({ text }) => ({ text, initials })));

describe("How to play's worked examples", () => {
  it.each(COUNTED)("$text counts for $initials by the names rules", ({ text, initials }) => {
    expect(initialsReadings(text)).toContain(initials);
  });

  it("Spider-Man fits S too, as its line says", () => expect(initialsReadings("Spider-Man")).toContain("S"));

  it("Rocky 2 fits no initials: names with digits are left out", () => expect(initialsReadings("Rocky 2")).toEqual([]));
});
