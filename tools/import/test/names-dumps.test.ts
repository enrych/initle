import { describe, expect, it } from "vitest";
import { isAliasRedirect } from "../src/names/alias-redirects";
import { firstNumberOf, lastNumberOf, valuesOf } from "../src/names/dump-rows";
import { yearBefore, yearlyViews } from "../src/names/pageviews";

describe("dump rows", () => {
  it("reads quoted values with their escapes, numbers and NULL, up to the count asked", () => {
    const line = String.raw`(12,0,'Schindler\'s_List',0,NULL,'a\\b'),`;
    expect(valuesOf(line, 6)).toEqual(["12", "0", "Schindler's_List", "0", null, "a\\b"]);
    expect(valuesOf(line, 3)).toEqual(["12", "0", "Schindler's_List"]);
  });

  it("reads a row's first and last numbers without the values between", () => {
    const line = String.raw`(10,'*..2NN:,@2)','2026-07-07 10:01:29','','page',1,22896130),`;
    expect(firstNumberOf(line)).toBe(10);
    expect(lastNumberOf(line)).toBe(22896130);
  });
});

describe("alias redirects", () => {
  it("keeps a redirect tagged as another name", () => {
    expect(isAliasRedirect(["Redirects from alternative names", "Printworthy redirects"])).toBe(true);
    expect(isAliasRedirect(["Redirects from initialisms"])).toBe(true);
  });

  it("drops untagged redirects, and those also tagged as not the thing's name", () => {
    expect(isAliasRedirect([])).toBe(false);
    expect(isAliasRedirect(["Unprintworthy redirects"])).toBe(false);
    expect(isAliasRedirect(["Redirects from alternative names", "Redirects from non-neutral names"])).toBe(false);
    expect(isAliasRedirect(["Redirects from members", "Redirects from short names"])).toBe(false);
  });
});

describe("page views", () => {
  it("counts the twelve months before the dump's month", () => {
    expect(yearBefore("2026-12")).toEqual(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(yearBefore("2027-01")[0]).toBe("2026-01");
  });

  it("makes a year's views twelve times the median month, so one month's spike doesn't count", () => {
    expect(yearlyViews([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10])).toBe(120);
    expect(yearlyViews([10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10_000_000, 10])).toBe(120);
    expect(yearlyViews([0, 0, 0, 0, 0, 0, 20, 20, 20, 20, 20, 20])).toBe(120);
  });
});
