import { describe, expect, it } from "vitest";
import { ENTRY_MAX_LENGTH, EntryText, initialsReadings, matchKey, spellingsOf, soundKey } from "../src";

describe("initialsReadings: the character rules", () => {
  it("counts every word", () => {
    expect(initialsReadings("The Dark Knight")).toEqual(["TDK"]);
    expect(initialsReadings("Robert Pattinson")).toEqual(["RP"]);
    expect(initialsReadings("Shah Rukh Khan")).toEqual(["SRK"]);
  });

  it("reads accented letters as plain letters", () => {
    expect(initialsReadings("Pokémon")).toEqual(["P"]);
    expect(initialsReadings("Émile Zola")).toEqual(["EZ"]);
    expect(initialsReadings("Ångström")).toEqual(["A"]);
  });

  it("reads letters with no plain decomposition by their usual Latin spelling", () => {
    expect(initialsReadings("Øresund Bridge")).toEqual(["OB"]);
    expect(initialsReadings("Łódź")).toEqual(["L"]);
    expect(initialsReadings("Æon Flux")).toEqual(["AF"]);
    expect(initialsReadings("Þingvellir")).toEqual(["T"]);
  });

  it("reads an acronym as one word", () => {
    expect(initialsReadings("NASA")).toEqual(["N"]);
    expect(initialsReadings("SRK")).toEqual(["S"]);
  });

  it("reads each dotted letter as a word, with or without a space after the dot", () => {
    expect(initialsReadings("J.K. Rowling")).toEqual(["JKR"]);
    expect(initialsReadings("J.R.R. Tolkien")).toEqual(["JRRT"]);
    expect(initialsReadings("J. R. R. Tolkien")).toEqual(["JRRT"]);
    expect(initialsReadings("U.S. Steel")).toEqual(["USS"]);
    expect(initialsReadings("Washington, D.C.")).toEqual(["WDC"]);
  });

  it("drops dots after initials and titles", () => {
    expect(initialsReadings("J. K. Rowling")).toEqual(["JKR"]);
    expect(initialsReadings("Mr. Bean")).toEqual(["MB"]);
    expect(initialsReadings("St. Louis")).toEqual(["SL"]);
  });

  it("drops symbols before reading letters, so a trademark sign adds none", () => {
    expect(initialsReadings("Pokémon™")).toEqual(["P"]);
    expect(matchKey("Pokémon™")).toBe("pokemon");
    expect(initialsReadings("Coca-Cola®")).toEqual(["C", "CC"]);
    expect(matchKey("ÉMILE ZOLA")).toBe("emilezola");
  });

  it("reads a lone & as 'and'", () => {
    expect(initialsReadings("Tom & Jerry")).toEqual(["TAJ"]);
    expect(initialsReadings("Tom and Jerry")).toEqual(["TAJ"]);
  });

  it("reads a hyphenated word both ways", () => {
    expect(initialsReadings("Spider-Man")).toEqual(["S", "SM"]);
    expect(initialsReadings("Jean-Paul Sartre")).toEqual(["JPS", "JS"]);
    expect(initialsReadings("Mexican–American War")).toEqual(["MAW", "MW"]);
    expect(initialsReadings("Mexican—American War")).toEqual(["MAW", "MW"]);
    expect(initialsReadings("Mexican−American War")).toEqual(["MAW", "MW"]);
  });

  it("reads a hyphenated phrase, one joined by a small word, only split: every word counts", () => {
    expect(initialsReadings("Mother-in-Law")).toEqual(["MIL"]);
    expect(initialsReadings("She-Hulk: Attorney-at-Law")).toEqual(["SAAL", "SHAAL"]);
    expect(initialsReadings("Jack-in-the-Box")).toEqual(["JITB"]);
    expect(initialsReadings("Rock-and-Roll")).toEqual(["RAR"]);
    expect(initialsReadings("Ab-Cd Ef-Gh Ij-Kl Mn-Op Man-of-War")).toEqual(["ACEGIKMOMOW", "AEIMMOW"]);
  });

  it("reads a colon as a word break, not part of a word", () => {
    expect(initialsReadings("She-Hulk: Attorney at Law")).toEqual(["SAAL", "SHAAL"]);
    expect(initialsReadings("She-Hulk:Attorney at Law")).toEqual(["SAAL", "SHAAL"]);
    expect(initialsReadings("Spider-Man: No Way Home")).toEqual(["SMNWH", "SNWH"]);
  });

  it("reads each hyphenated word both ways, independently", () => {
    expect(initialsReadings("Jean-Paul Belmondo-Smith")).toEqual(["JB", "JBS", "JPB", "JPBS"]);
  });

  it("reads only all-joined and all-split past three hyphenated words, so a long chain stays two readings", () => {
    expect(initialsReadings("Ab-Cd Ef-Gh Ij-Kl Mn-Op")).toEqual(["AEIM", "ACEGIKMO"].sort());
    expect(initialsReadings(Array.from({ length: 22 }, () => "Ab-Cd").join(" "))).toEqual(["A".repeat(22), "AC".repeat(22)]);
  });

  it("drops other symbols attached to a word", () => {
    expect(initialsReadings("C++")).toEqual(["C"]);
    expect(initialsReadings("Ke$ha")).toEqual(["K"]);
    expect(initialsReadings("AT&T")).toEqual(["A"]);
    expect(initialsReadings("AC/DC")).toEqual(["A"]);
    expect(initialsReadings("$uicideboy$")).toEqual(["U"]);
  });

  it("drops punctuation", () => {
    expect(initialsReadings("Schindler's List")).toEqual(["SL"]);
    expect(initialsReadings("'Allo 'Allo!")).toEqual(["AA"]);
    expect(initialsReadings("Hello, Dolly!")).toEqual(["HD"]);
    expect(initialsReadings("Star Wars: The Last Jedi")).toEqual(["SWTLJ"]);
    expect(initialsReadings("Who Framed Roger Rabbit?")).toEqual(["WFRR"]);
    expect(initialsReadings("(I Can't Get No) Satisfaction")).toEqual(["ICGNS"]);
    expect(initialsReadings("Star Wars : The Last Jedi")).toEqual(["SWTLJ"]);
    expect(initialsReadings("Tom - Jerry")).toEqual(["TJ"]);
    expect(initialsReadings("Tom — Jerry")).toEqual(["TJ"]);
  });

  it("leaves out names with digits", () => {
    expect(initialsReadings("3 Idiots")).toEqual([]);
    expect(initialsReadings("Special 26")).toEqual([]);
    expect(initialsReadings("Blink-182")).toEqual([]);
    expect(initialsReadings("Catch-22")).toEqual([]);
    expect(initialsReadings("Special ٢٦")).toEqual([]);
    expect(initialsReadings("E=mc²")).toEqual([]);
  });

  it("leaves out names with a word in another script, which can't be typed in Latin letters", () => {
    expect(initialsReadings("Москва")).toEqual([]);
    expect(initialsReadings("Tokyo 東京")).toEqual([]);
  });

  it("has no reading for text with no letters", () => {
    expect(initialsReadings("")).toEqual([]);
    expect(initialsReadings(" ?! ")).toEqual([]);
  });
});

describe("matchKey", () => {
  it("is lowercase letters only", () => {
    expect(matchKey("  The   Dark Knight ")).toBe("thedarkknight");
    expect(matchKey("Pokémon")).toBe("pokemon");
    expect(matchKey("Øresund")).toBe("oresund");
  });

  it("follows the same character rules as the initials", () => {
    expect(matchKey("J. K. Rowling")).toBe("jkrowling");
    expect(matchKey("Tom & Jerry")).toBe(matchKey("tom and jerry"));
    expect(matchKey("Ke$ha")).toBe("keha");
    expect(matchKey("C++")).toBe("c");
    expect(matchKey("Schindler's List")).toBe("schindlerslist");
    expect(matchKey("Star Wars: The Last Jedi")).toBe("starwarsthelastjedi");
  });

  it("is the same however the words are spaced or dotted", () => {
    for (const typed of ["JK Rowling", "J K Rowling", "J.K. Rowling", "j. k. rowling"]) expect(matchKey(typed)).toBe("jkrowling");
  });

  it("drops the hyphen of a hyphenated word", () => {
    expect(matchKey("Spider-Man")).toBe("spiderman");
    expect(matchKey("Spider-Man")).toBe(matchKey("Spiderman"));
  });

  it("keeps digits, so typed text with digits matches no name in the index", () => {
    expect(matchKey("3 Idiots")).toBe("3idiots");
    expect(matchKey("3 Idiots")).not.toBe(matchKey("Idiots"));
    expect(soundKey(matchKey("3 Idiots"))).not.toBe(soundKey(matchKey("Idiots")));
  });
});

describe("soundKey", () => {
  it("is the same for names that sound the same", () => {
    expect(soundKey(matchKey("Robert Patinson"))).toBe(soundKey(matchKey("Robert Pattinson")));
    expect(soundKey(matchKey("Shah Rukh Kahn"))).toBe(soundKey(matchKey("Shah Rukh Khan")));
  });

  it("differs for names that sound different", () => {
    expect(soundKey(matchKey("Robert Pattinson"))).not.toBe(soundKey(matchKey("Robert Plant")));
  });
});

describe("spellingsOf: the entity_aliases rows of one name", () => {
  it("is one row for a plain name", () => {
    expect(spellingsOf("Robert Pattinson")).toEqual([{ initials: "RP", matchKey: "robertpattinson" }]);
  });

  it("is one row per reading, so a hyphenated name typed any way matches in each round it fits", () => {
    const rows = spellingsOf("Spider-Man").map(({ initials, matchKey }) => `${initials}:${matchKey}`);
    expect(rows).toEqual(["S:spiderman", "SM:spiderman"]);
    for (const typed of ["Spider-Man", "Spider Man", "Spiderman"]) expect(matchKey(typed)).toBe("spiderman");
  });

  it("is nothing for a name left out", () => {
    expect(spellingsOf("3 Idiots")).toEqual([]);
  });

  it("matches what a player types, under the round's initials", () => {
    const typed = (text: string, initials: string) => spellingsOf("Tom & Jerry").some((row) => row.initials === initials && row.matchKey === matchKey(text));
    expect(typed("tom and jerry", "TAJ")).toBe(true);
    expect(typed("Tom & Jerry", "TAJ")).toBe(true);
    expect(typed("Tom & Jerry", "TJ")).toBe(false);
  });
});

describe("EntryText: what an entry may be", () => {
  it("is trimmed text of 1 to ENTRY_MAX_LENGTH characters", () => {
    expect(EntryText.parse("  Taylor Swift ")).toBe("Taylor Swift");
    expect(EntryText.safeParse("t".repeat(ENTRY_MAX_LENGTH)).success).toBe(true);
    expect(EntryText.safeParse(` ${"t".repeat(ENTRY_MAX_LENGTH)} `).success).toBe(true);
  });

  it("refuses blank text, text that is too long, and anything but text", () => {
    for (const refused of ["", "   ", "t".repeat(ENTRY_MAX_LENGTH + 1), 7, null, undefined]) expect(EntryText.safeParse(refused).success, String(refused)).toBe(false);
  });
});
