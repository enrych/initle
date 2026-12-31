import { describe, expect, it } from "vitest";
import { naturalAlias, recognisableAlias } from "../src";

describe("naturalAlias: the spelling a reveal shows an entity by", () => {
  it("prefers an alias that is a run of the label's words", () => {
    expect(naturalAlias("Arnold Schwarzenegger", ["Schwarzie", "Schwarzenegger"])).toBe("Schwarzenegger");
    expect(naturalAlias("Sylvester Stallone", ["Sly", "Stallone"])).toBe("Stallone");
    expect(naturalAlias("William Shakespeare", ["Shackspeare", "Shak.", "Shakespear", "Shakespeare", "Shakspeare"])).toBe("Shakespeare");
    expect(naturalAlias("Shaquille O'Neal", ["Shaq", "Shaqtus", "Shaquille", "Shaqzilla"])).toBe("Shaquille");
  });

  it("prefers the label itself, the longest run, when it is one of the aliases", () => {
    expect(naturalAlias("Taylor Swift", ["Tay Swift", "Taylor Swift"])).toBe("Taylor Swift");
    expect(naturalAlias("Quentin Xabar", ["Quent Xabar", "Q Xabar", "Quentin Xabar"])).toBe("Quentin Xabar");
  });

  it("reads hyphenated and accented words as the label's words", () => {
    expect(naturalAlias("Sri Lanka", ["Serendib", "Sri-Lanka"])).toBe("Sri-Lanka");
    expect(naturalAlias("Beyoncé Knowles", ["Queen Bey", "Beyonce"])).toBe("Beyonce");
  });

  it("else the label's own form, spelt another way", () => {
    expect(naturalAlias("Spider-Man", ["Spidey", "Spiderman"])).toBe("Spiderman");
  });

  it("else the shortest alias that isn't an acronym, the first of equals", () => {
    expect(naturalAlias("Australia", ["Stralia", "Strayalia"])).toBe("Stralia");
    expect(naturalAlias("Michael Schumacher", ["Schuey", "Schumi"])).toBe("Schuey");
  });

  it("shows an acronym (all capitals) only when nothing else fits", () => {
    expect(naturalAlias("Spider-Man: Brand New Day", ["SMBND", "Spideyday"])).toBe("Spideyday");
    expect(naturalAlias("Spider-Man: Brand New Day", ["SMBND"])).toBe("SMBND");
    expect(naturalAlias("San Diego", ["Sandi", "SD"])).toBe("Sandi");
    expect(naturalAlias("Soviet Union", ["SU"])).toBe("SU");
  });
});

describe("recognisableAlias: the natural alias, when it reads as the label", () => {
  it("is a run of the label's words, or the label spelt another way", () => {
    expect(recognisableAlias("Arnold Schwarzenegger", ["Arnie", "Schwarzenegger"])).toBe("Schwarzenegger");
    expect(recognisableAlias("Taylor Swift", ["Taylor Swift"])).toBe("Taylor Swift");
    expect(recognisableAlias("Spider-Man", ["Spidey", "Spiderman"])).toBe("Spiderman");
  });

  it("is none when only a nickname, a foreign form or an acronym fits", () => {
    expect(recognisableAlias("Scarlett Johansson", ["ScarJo"])).toBeNull();
    expect(recognisableAlias("Australia", ["Stralia", "'Straya", "Stria"])).toBeNull();
    expect(recognisableAlias("Paul the Apostle", ["Scha’ul", "Saulus"])).toBeNull();
    expect(recognisableAlias("Spider-Man: Brand New Day", ["SMBND"])).toBeNull();
  });
});
