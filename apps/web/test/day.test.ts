import { DAILY_EPOCH } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { msToLocalMidnight } from "../src/shared/time/midnight";
import { todayNumber } from "../src/features/daily/streak";

// vitest.config.ts runs tests in America/New_York.
const at = (iso: string) => Date.parse(iso);
const H = 3_600_000;

describe("todayNumber", () => {
  it("is day 1 on the epoch's date", () => expect(todayNumber(DAILY_EPOCH + 12 * H)).toBe(1));
  it("follows this device's local date, not UTC's", () => {
    expect(todayNumber(at("2026-12-21T03:00:00Z"))).toBe(todayNumber(at("2026-12-20T15:00:00Z"))); // 22:00 local on the 20th
    expect(todayNumber(at("2026-12-21T06:00:00Z"))).toBe(todayNumber(at("2026-12-20T15:00:00Z")) + 1); // 01:00 local on the 21st
  });
});

describe("msToLocalMidnight", () => {
  it("counts to the next local midnight", () => expect(msToLocalMidnight(at("2026-12-20T23:00:00-05:00"))).toBe(H));
  it("is right on a 25-hour day (DST ends)", () => expect(msToLocalMidnight(at("2026-11-01T00:00:00-04:00"))).toBe(25 * H));
  it("is right on a 23-hour day (DST starts)", () => expect(msToLocalMidnight(at("2026-03-08T00:00:00-05:00"))).toBe(23 * H));
});
