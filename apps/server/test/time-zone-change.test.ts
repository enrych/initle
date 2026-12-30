// A player's stored time zone moves to the one their requests name only while both show the same date, so a switch
// never replays or skips the date of a Daily.
import { describe, expect, it } from "vitest";
import { validZone } from "../src/platform/time-zones";
import { zoneAfterRequest } from "../src/players/time-zone-change";

const INDIA = validZone("Asia/Kolkata")!;

describe("the zone stored after a request", () => {
  it("is the first zone a request names", () => {
    expect(zoneAfterRequest(null, INDIA, Date.parse("2027-03-10T23:00:00Z"))).toBe(INDIA);
    expect(zoneAfterRequest(null, null, Date.parse("2027-03-10T23:00:00Z"))).toBeNull();
  });

  it("stays when the request names none, or the same one", () => {
    const now = Date.parse("2027-03-10T12:00:00Z");
    expect(zoneAfterRequest("UTC", null, now)).toBe("UTC");
    expect(zoneAfterRequest("UTC", "UTC", now)).toBe("UTC");
  });

  it("moves to the requested zone while both show the same date", () => {
    // 12:00 UTC on the 10th is 17:30 on the 10th in India.
    expect(zoneAfterRequest("UTC", INDIA, Date.parse("2027-03-10T12:00:00Z"))).toBe(INDIA);
    expect(zoneAfterRequest(INDIA, "UTC", Date.parse("2027-03-10T12:00:00Z"))).toBe("UTC");
  });

  it("stays while the two show different dates, so no date is played twice or skipped", () => {
    // 23:00 UTC on the 10th is 04:30 on the 11th in India: moving east would skip the rest of the 10th...
    expect(zoneAfterRequest("UTC", INDIA, Date.parse("2027-03-10T23:00:00Z"))).toBe("UTC");
    // ...and moving west would open the 10th again.
    expect(zoneAfterRequest(INDIA, "UTC", Date.parse("2027-03-10T23:00:00Z"))).toBe(INDIA);
    // 00:30 UTC on the 11th: the 11th in both.
    expect(zoneAfterRequest("UTC", INDIA, Date.parse("2027-03-11T00:30:00Z"))).toBe(INDIA);
  });
});
