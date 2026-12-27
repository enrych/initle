import { describe, expect, it } from "vitest";
import { WELL_KNOWN_FAME } from "@initle/core";
import { applyCommonWordRule, kindFameOf, type OrdinaryWords } from "../src/names/common-words";
import { indexName } from "../src/names/indexed-name";

// Words as the ENABLE list has them ("reno" and "roosevelt" aren't in it), and the kinds whose label is one word, with
// the views of their articles. Fames are the December 2026 build's.
const WORDS: OrdinaryWords = {
  dictionary: new Set(["dog", "grain", "sunflower", "tango", "titanic", "avatar", "apple"]),
  kindFame: kindFameOf([
    { label: "Dog", fame: 1_400_000 },
    { label: "Apple", fame: 900_000 },
    { label: "Grain", fame: 60_000 },
    { label: "Sunflower", fame: 250_000 },
    { label: "Tango", fame: 300_000 },
  ]),
};

const nameOf = (title: string, fame: number, aliases: string[] = []) => indexName({ wikidataId: 1, title, label: title, aliases, fame })!;
const verdictOf = (title: string, fame: number, aliases: string[] = []) => applyCommonWordRule(nameOf(title, fame, aliases), WORDS, WELL_KNOWN_FAME);

describe("the common-word rule: a name must beat the word", () => {
  it("leaves out an ordinary word whose ordinary meaning is better known, and a name left with no spelling", () => {
    for (const [title, fame] of [["Dog", 197_592], ["Grain", 2_436], ["Sunflower", 98_844], ["Tango", 9_072]] as const) {
      const verdict = verdictOf(title, fame);
      expect(verdict.kept, title).toBeNull();
      expect(verdict.blocked).toEqual([title.toLowerCase()]);
    }
  });

  it("keeps an ordinary word for a thing better known than the word's meaning", () => {
    const appleInc = verdictOf("Apple Inc.", 2_427_949, ["Apple"]);
    expect(appleInc.kept?.spellings.map((s) => s.matchKey)).toEqual(["appleinc", "apple"]);
    expect(appleInc.keptForFame).toEqual(["apple"]);
  });

  it("keeps a dictionary word that names no kind when the name is well known", () => {
    for (const [title, fame] of [["Titanic", 2_460_636], ["Avatar", 2_217_324]] as const) {
      expect(verdictOf(title, fame).keptForFame, title).toEqual([title.toLowerCase()]);
      expect(verdictOf(title, WELL_KNOWN_FAME - 1).kept, title).toBeNull();
    }
  });

  it("keeps a word that isn't an ordinary English word, however little known", () => {
    for (const [title, fame] of [["Reno", 11_196], ["Roosevelt", 21_162]] as const) expect(verdictOf(title, fame)).toEqual({ kept: nameOf(title, fame), blocked: [], keptForFame: [] });
  });

  it("never blocks a spelling of more than one word, and keeps the name by its other spellings", () => {
    const verdict = verdictOf("Grain Elevator", 10, ["Grain"]);
    expect(verdict.kept?.spellings.map((s) => s.matchKey)).toEqual(["grainelevator"]);
    expect(verdict.blocked).toEqual(["grain"]);
  });
});
