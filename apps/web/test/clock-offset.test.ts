import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clockOffset, leastClockOffset } from "../src/shared/time/time";

const SENT_AT = Date.parse("2026-12-27T10:00:00.000Z");

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"] }));
afterEach(() => vi.useRealTimers());

describe("clockOffset", () => {
  it("is how far the server's clock is ahead, taking the server's time as halfway through the round trip", () => {
    vi.setSystemTime(SENT_AT + 400);
    expect(clockOffset(SENT_AT, SENT_AT + 5_200)).toBe(5_000);
  });

  it("is negative when the server's clock is behind", () => {
    vi.setSystemTime(SENT_AT + 200);
    expect(clockOffset(SENT_AT, SENT_AT - 2_900)).toBe(-3_000);
  });

  it("is the difference itself when the answer came at once", () => {
    vi.setSystemTime(SENT_AT);
    expect(clockOffset(SENT_AT, SENT_AT + 750)).toBe(750);
  });
});

describe("leastClockOffset", () => {
  it("takes the server's time as read when the answer arrived: the server can't be less ahead than that", () => {
    vi.setSystemTime(SENT_AT + 400);
    expect(leastClockOffset(SENT_AT + 5_200)).toBe(4_800);
    expect(leastClockOffset(SENT_AT + 5_200)).toBeLessThan(clockOffset(SENT_AT, SENT_AT + 5_200));
  });
});
