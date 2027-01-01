import { describe, expect, it } from "vitest";
import { dateDay, dayDate, dayNumber, localDay, weekdayOf, msToMidnight, reminderText, resetText, streakAtRiskText, untilText, wallClock } from "../src";

const at = (iso: string) => Date.parse(iso);
const H = 3_600_000;

describe("the Daily's calendar", () => {
  it("day 1 is 2026-11-01 (UTC)", () => {
    expect(dayNumber(Date.UTC(2026, 10, 1, 12))).toBe(1);
    expect(dayDate(1)).toBe("2026-11-01");
    expect(dayDate(dayNumber(Date.UTC(2026, 11, 20, 23, 59)))).toBe("2026-12-20");
  });

  it("names a date's day of the week, whatever the time zone it is read in", () => {
    expect(["2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07"].map(weekdayOf)).toEqual(["fri", "sat", "sun", "mon", "tue", "wed", "thu"]);
  });
});

describe("localDay", () => {
  it("is the player's local date, not UTC's", () => {
    const now = at("2026-12-20T20:00:00Z");
    expect(localDay("UTC", now)).toBe(dateDay("2026-12-20"));
    expect(localDay("Asia/Kolkata", now)).toBe(dateDay("2026-12-21")); // 01:30 the next day
    expect(localDay("America/Los_Angeles", now)).toBe(dateDay("2026-12-20")); // 12:00
    expect(localDay("Pacific/Kiritimati", at("2026-12-20T10:00:00Z"))).toBe(dateDay("2026-12-21")); // UTC+14
    expect(localDay("Etc/GMT+12", at("2026-12-20T11:59:00Z"))).toBe(dateDay("2026-12-19")); // UTC-12
  });

  it("falls back to the UTC date for no zone or an unknown one", () => {
    const now = at("2026-12-20T23:00:00Z");
    expect(localDay(null, now)).toBe(dayNumber(now));
    expect(localDay("Mars/Olympus_Mons", now)).toBe(dayNumber(now));
    expect(wallClock("Nope/Nope", now)).toBeNull();
  });

  it("is always within a day of UTC's", () => {
    for (let t = at("2026-12-20T00:00:00Z"); t < at("2026-12-21T00:00:00Z"); t += H / 2) {
      for (const z of ["Pacific/Kiritimati", "Etc/GMT+12", "Asia/Kathmandu", "America/St_Johns"]) expect(Math.abs(localDay(z, t) - dayNumber(t))).toBeLessThanOrEqual(1);
    }
  });

  it("follows DST: consecutive local dates stay consecutive across a 23- and a 25-hour day", () => {
    // New York: clocks go forward 2026-03-08 and back 2026-11-01.
    expect(localDay("America/New_York", at("2026-03-08T04:59:00Z"))).toBe(dateDay("2026-03-07")); // 23:59 EST
    expect(localDay("America/New_York", at("2026-03-08T05:00:00Z"))).toBe(dateDay("2026-03-08")); // 00:00 EST
    expect(localDay("America/New_York", at("2026-03-09T03:59:00Z"))).toBe(dateDay("2026-03-08")); // 23:59 EDT
    expect(localDay("America/New_York", at("2026-03-09T04:00:00Z"))).toBe(dateDay("2026-03-09")); // 00:00 EDT
    expect(localDay("America/New_York", at("2026-11-02T04:59:00Z"))).toBe(dateDay("2026-11-01")); // 23:59 EST
    expect(localDay("America/New_York", at("2026-11-02T05:00:00Z"))).toBe(dateDay("2026-11-02"));
  });
});

describe("msToMidnight", () => {
  it("counts to the next local midnight", () => {
    expect(msToMidnight("UTC", at("2026-12-20T20:47:30Z"))).toBe(3 * H + 12.5 * 60_000);
    expect(msToMidnight("Asia/Kolkata", at("2026-12-20T15:00:00Z"))).toBe(3.5 * H); // 20:30 IST
  });

  it("counts a DST day's real length", () => {
    // 01:00 on New York's 23-hour day: midnight is 22 h away; on its 25-hour day, 24 h.
    expect(msToMidnight("America/New_York", at("2026-03-08T06:00:00Z"))).toBe(22 * H);
    expect(msToMidnight("America/New_York", at("2026-11-01T05:00:00Z"))).toBe(24 * H);
  });
});

describe("UI text", () => {
  it("says when the Daily resets and what's at stake", () => {
    expect(resetText(3 * H + 12 * 60_000 + 59_000)).toBe("New initials at midnight · in 3 h 12 m");
    expect(untilText(45 * 60_000)).toBe("45 m");
    expect(untilText(10_000)).toBe("under a minute");
    expect(streakAtRiskText(6)).toBe("Play today to keep your 6-day streak");
    expect(reminderText(6)).toBe("Your 6-day streak ends at midnight");
  });
});
