import { describe, expect, it } from "vitest";
import { checkPhrase, containsBlocked, dayDate, dayNumber, evaluateGuess, fakeMatchesInitials, fitsInitials, initials, osaDistance, phraseKey, puzzleProblem, puzzleProblems, puzzleProblemText, wordsMatch, type Puzzle } from "../src";

describe("initials", () => {
  it("keeps colons as tiles", () => {
    expect(initials("The Lord of the Rings: The Two Towers")).toBe("T L O T R : T T T");
  });
  it("handles apostrophes and commas", () => {
    expect(initials("Don't cry over spilt milk")).toBe("D C O S M");
    expect(initials("When in Rome, do as the Romans do")).toBe("W I R D A T R D");
  });
  it("shows numbers whole", () => {
    expect(initials("12 Angry Men")).toBe("12 A M");
  });
});

describe("matching", () => {
  it("osa distance counts transpositions as 1", () => {
    expect(osaDistance("towers", "towres")).toBe(1);
  });
  it("allows one typo only on 5+ letter words", () => {
    expect(wordsMatch("towers", "towres")).toBe(true);
    expect(wordsMatch("cat", "car")).toBe(false);
  });
  it("normalizes diacritics, case and number words", () => {
    expect(phraseKey("The Twelve Angry Men")).toBe(phraseKey("12 angry men"));
    expect(phraseKey("Pokémon")).toBe("pokemon");
  });
});

describe("evaluateGuess", () => {
  const answer = "I Know What You Did Last Summer";
  it("locks partial words and accumulates", () => {
    const a = evaluateGuess(answer, [], "know summer", []);
    expect(a.newlyLocked.sort()).toEqual([1, 6]);
    expect(a.solved).toBe(false);
    const b = evaluateGuess(answer, [], "i what you did last", a.newlyLocked);
    expect(b.solved).toBe(true);
  });
  it("one guessed word locks one answer word", () => {
    const r = evaluateGuess("The Lord of the Rings: The Two Towers", [], "the", []);
    expect(r.newlyLocked).toEqual([0]);
  });
  it("solves via alias", () => {
    const r = evaluateGuess("The Lord of the Rings: The Two Towers", ["The Two Towers"], "two towers", []);
    expect(r.solved).toBe(true);
  });
  it("ignores punctuation in the guess", () => {
    expect(evaluateGuess("Don't cry over spilt milk", [], "dont cry over spilt milk!", []).solved).toBe(true);
  });
});

describe("fake initials", () => {
  it("accepts matching initials, any case", () => {
    expect(fitsInitials("Piece of cake", "pizza or crumble")).toBe(true);
    expect(fitsInitials("Piece of cake", "pizza crumble")).toBe(false);
    expect(fitsInitials("The Lord of the Rings: The Two Towers", "Tiny Lamps on Tall Rocks: Ten Tiny Toads")).toBe(true);
  });

  it("matches the board's initials as the client sees them: one word each, \"&\" by \"&\" or \"and\"", () => {
    expect(fakeMatchesInitials(["R", "&", "J"], "rock and jazz")).toBe(true);
    expect(fakeMatchesInitials(["R", "&", "J"], "rock & jazz")).toBe(true);
    expect(fakeMatchesInitials(["R", "&", "J"], "rock or jazz")).toBe(false);
    expect(fakeMatchesInitials(["R", "J"], "rock jazz blues")).toBe(false);
    expect(fitsInitials("Rock & Jazz", "rock and jazz")).toBe(true);
  });
});

describe("moderation", () => {
  it("blocks in family mode only", () => {
    expect(containsBlocked("what the fuck")).toBe(true);
    expect(checkPhrase("what the fuck", true).ok).toBe(false);
    expect(checkPhrase("what the fuck", false).ok).toBe(true);
    expect(checkPhrase("Scunthorpe is lovely", true).ok).toBe(true);
  });
});

describe("daily calendar", () => {
  it("day 1 is 2026-11-01 (UTC)", () => {
    expect(dayNumber(Date.UTC(2026, 10, 1, 12))).toBe(1);
    expect(dayDate(1)).toBe("2026-11-01");
    expect(dayDate(dayNumber(Date.UTC(2026, 11, 20, 23, 59)))).toBe("2026-12-20");
  });
});

describe("puzzleProblems (content checked on load)", () => {
  const p = (id: string, text: string, hint: string, pack = "idioms"): Puzzle => ({ id, pack, text, hint, aliases: [] });
  it("passes good puzzles", () => {
    expect(puzzleProblems([p("idioms-1", "Piece of cake", "Very easy"), p("idioms-2", "Don't cry over spilt milk", "No point regretting it")]).size).toBe(0);
  });
  it("flags one word, a hint that gives an answer word away, and a repeat within a pack (the first stays)", () => {
    const problems = puzzleProblems([
      p("idioms-1", "Piece of cake", "Very easy"),
      p("idioms-2", "Mockingbird", "A bird"),
      p("idioms-3", "Kill two birds with one stone", "Two birds, one throw"),
      p("idioms-4", "piece of CAKE!", "Simple"),
      p("movies-1", "Piece of Cake", "A film", "movies"),
      p("idioms-5", "What you see", "What's on show"),
    ]);
    expect([...problems.keys()]).toEqual(["idioms-2", "idioms-3", "idioms-4"]);
    expect(problems.get("idioms-2")).toEqual({ reason: "fewer than two words" });
    expect(problems.get("idioms-3")).toEqual({ reason: "hint gives away an answer word", detail: "birds" });
    expect(problems.get("idioms-4")).toEqual({ reason: "same answer as another puzzle in its pack" });
  });
  it("checks one answer and hint on their own", () => {
    expect(puzzleProblem("Forrest Gump", "1994 film by Robert Zemeckis")).toBeNull();
    expect(puzzleProblem("Forrest Gump", "Forrest and friends")).toEqual({ reason: "hint gives away an answer word", detail: "Forrest" });
    expect(puzzleProblemText({ reason: "hint gives away an answer word", detail: "Forrest" })).toBe("hint gives away an answer word (Forrest)");
  });
});

