import { initialsReadings } from "@initle/core";
import { describe, expect, it } from "vitest";
import { GAME_EXAMPLE, WORKED_EXAMPLES } from "../src/shared/game/example";

const COUNTED = WORKED_EXAMPLES.flatMap(({ initials, entries }) => entries.filter((entry) => entry.counts).map(({ text }) => ({ text, initials })));

describe("How to play's worked examples", () => {
  it.each(COUNTED)("$text counts for $initials by the names rules", ({ text, initials }) => {
    expect(initialsReadings(text)).toContain(initials);
  });

  it("Spider-Man: No Way Home fits SNWH too, as its line says", () => expect(initialsReadings("Spider-Man: No Way Home")).toContain("SNWH"));

  it("Grand Theft Auto 5 fits no initials: names with digits are left out", () => expect(initialsReadings("Grand Theft Auto 5")).toEqual([]));
});

describe("the game's example", () => {
  it("fits its initials with the entry that doesn't count: it's turned down for being no name, not for the letters", () => {
    expect(initialsReadings(GAME_EXAMPLE.notCounted.text)).toContain(GAME_EXAMPLE.initials);
  });

  it.each(GAME_EXAMPLE.names)("$text counts for the example's initials by the names rules", ({ text }) => {
    expect(initialsReadings(text)).toContain(GAME_EXAMPLE.initials);
  });
});
