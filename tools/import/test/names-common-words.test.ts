import { describe, expect, it } from "vitest";
import { WELL_KNOWN_FAME } from "@initle/core";
import { applyCommonWordRule, kindFameOf, type OrdinaryWords } from "../src/names/common-words";
import { indexName } from "../src/names/indexed-name";

// Words as the ENABLE list has them ("reno", "roosevelt" and "fido" aren't in it). The kinds' fames are made up, the
// names' are the December 2026 build's; the common sunflower is reached by the redirect "Sunflower", the dog by "Fido"
// too (not a dictionary word, so it doesn't count).
const DICTIONARY = new Set(["dog", "grain", "sunflower", "tango", "titanic", "avatar", "apple"]);
const WORDS: OrdinaryWords = {
  dictionary: DICTIONARY,
  kindFame: kindFameOf(
    [
      { title: "Dog", redirects: ["Fido"], fame: 1_400_000 },
      { title: "Apple", redirects: [], fame: 900_000 },
      { title: "Grain", redirects: [], fame: 60_000 },
      { title: "Sunflower (mascot)", redirects: [], fame: 500 },
      { title: "Common sunflower", redirects: ["Sunflower"], fame: 250_000 },
      { title: "Tango (dance)", redirects: [], fame: 300_000 },
    ],
    DICTIONARY,
  ),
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
    for (const [title, fame] of [["Reno", 11_196], ["Roosevelt", 21_162], ["Fido", 50]] as const) expect(verdictOf(title, fame)).toEqual({ kept: nameOf(title, fame), blocked: [], keptForFame: [] });
  });

  it("never blocks a spelling of more than one word, and keeps the name by its other spellings", () => {
    const verdict = verdictOf("Grain Elevator", 10, ["Grain"]);
    expect(verdict.kept?.spellings.map((s) => s.matchKey)).toEqual(["grainelevator"]);
    expect(verdict.blocked).toEqual(["grain"]);
  });
});
