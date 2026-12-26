import { describe, expect, it } from "vitest";
import { CONFIG, checkName } from "../src";

describe("checkName", () => {
  it("cleans a name: control characters out, spaces single, cut to the longest allowed", () => {
    expect(checkName("  Ada\u0000   Lovelace \n")).toEqual({ ok: true, text: "Ada Lovelace" });
    expect(checkName("x".repeat(CONFIG.NAME_MAX + 5))).toEqual({ ok: true, text: "x".repeat(CONFIG.NAME_MAX) });
  });

  it("asks for a name when nothing is left", () => {
    expect(checkName(" \n ")).toEqual({ ok: false, message: "Pick a name." });
  });

  it("refuses a rude word, however it is cased, accented, punctuated or pluralised; not one inside another word", () => {
    for (const rude of ["what the fuck", "SHIT", "b.i.t.c.h", "shíts"]) expect(checkName(rude), rude).toEqual({ ok: false, message: "Pick a different name." });
    expect(checkName("Scunthorpe").ok).toBe(true);
  });
});
