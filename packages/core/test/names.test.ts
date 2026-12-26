import { describe, expect, it } from "vitest";
import { initialsReadings, matchKey, nameSpellings, soundKey } from "../src";

describe("initialsReadings: #135's character rules", () => {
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
    expect(initialsReadings("U.S. Steel")).toEqual(["US"]);
  });

  it("drops dots after initials and titles", () => {
    expect(initialsReadings("J. K. Rowling")).toEqual(["JKR"]);
    expect(initialsReadings("Mr. Bean")).toEqual(["MB"]);
    expect(initialsReadings("St. Louis")).toEqual(["SL"]);
  });

  it("reads a lone & as 'and'", () => {
    expect(initialsReadings("Tom & Jerry")).toEqual(["TAJ"]);
    expect(initialsReadings("Tom and Jerry")).toEqual(["TAJ"]);
  });

  it("reads a hyphenated word both ways", () => {
    expect(initialsReadings("Spider-Man")).toEqual(["S", "SM"]);
    expect(initialsReadings("Jean-Paul Sartre")).toEqual(["JPS", "JS"]);
    expect(initialsReadings("Mexican–American War")).toEqual(["MAW", "MW"]);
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
  });

  it("leaves out names with digits", () => {
    expect(initialsReadings("3 Idiots")).toEqual([]);
    expect(initialsReadings("Special 26")).toEqual([]);
    expect(initialsReadings("Blink-182")).toEqual([]);
    expect(initialsReadings("Catch-22")).toEqual([]);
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
  it("is lowercase letters and single spaces", () => {
    expect(matchKey("  The   Dark Knight ")).toBe("the dark knight");
    expect(matchKey("Pokémon")).toBe("pokemon");
    expect(matchKey("Øresund")).toBe("oresund");
  });

  it("follows the same character rules as the initials", () => {
    expect(matchKey("J. K. Rowling")).toBe("j k rowling");
    expect(matchKey("Tom & Jerry")).toBe(matchKey("tom and jerry"));
    expect(matchKey("Ke$ha")).toBe("keha");
    expect(matchKey("C++")).toBe("c");
    expect(matchKey("Schindler's List")).toBe("schindlers list");
    expect(matchKey("Star Wars: The Last Jedi")).toBe("star wars the last jedi");
  });

  it("joins a hyphenated word", () => {
    expect(matchKey("Spider-Man")).toBe("spiderman");
    expect(matchKey("Spider-Man")).toBe(matchKey("Spiderman"));
  });

  it("keeps digits, so typed text with digits matches no name in the index", () => {
    expect(matchKey("3 Idiots")).toBe("3 idiots");
  });
});

describe("soundKey", () => {
  it("is the same for names that sound the same", () => {
    expect(soundKey(matchKey("Robert Patinson"))).toBe(soundKey(matchKey("Robert Pattinson")));
    expect(soundKey(matchKey("Shah Rukh Kahn"))).toBe(soundKey(matchKey("Shah Rukh Khan")));
  });

  it("ignores spacing, as a hyphenated name is typed either way", () => {
    expect(soundKey("spider man")).toBe(soundKey("spiderman"));
  });

  it("differs for names that sound different", () => {
    expect(soundKey(matchKey("Robert Pattinson"))).not.toBe(soundKey(matchKey("Robert Plant")));
  });
});

describe("nameSpellings: the name_spellings rows of one name", () => {
  it("is one row for a plain name", () => {
    expect(nameSpellings("Robert Pattinson")).toEqual([{ initials: "RP", matchKey: "robert pattinson", soundKey: soundKey("robert pattinson") }]);
  });

  it("finds a hyphenated name under both readings, typed with the hyphen, as one word or as two", () => {
    const rows = nameSpellings("Spider-Man").map(({ initials, matchKey }) => `${initials}:${matchKey}`);
    expect(rows).toEqual(["S:spiderman", "SM:spider man", "SM:spiderman"]);
  });

  it("is nothing for a name left out", () => {
    expect(nameSpellings("3 Idiots")).toEqual([]);
  });

  it("matches what a player types, under the round's initials", () => {
    const typed = (text: string, initials: string) => nameSpellings("Tom & Jerry").some((row) => row.initials === initials && row.matchKey === matchKey(text));
    expect(typed("tom and jerry", "TAJ")).toBe(true);
    expect(typed("Tom & Jerry", "TAJ")).toBe(true);
    expect(typed("Tom & Jerry", "TJ")).toBe(false);
  });
});
