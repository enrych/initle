import { describe, expect, it } from "vitest";
import { msToLocalMidnight } from "../src/shared/time/time";

// vitest.config.ts runs tests in America/New_York.
const at = (iso: string) => Date.parse(iso);
const H = 3_600_000;

describe("msToLocalMidnight", () => {
  it("counts to the next local midnight", () => expect(msToLocalMidnight(at("2026-12-20T23:00:00-05:00"))).toBe(H));
  it("is right on a 25-hour day (DST ends)", () => expect(msToLocalMidnight(at("2026-11-01T00:00:00-04:00"))).toBe(25 * H));
  it("is right on a 23-hour day (DST starts)", () => expect(msToLocalMidnight(at("2026-03-08T00:00:00-05:00"))).toBe(23 * H));
});
