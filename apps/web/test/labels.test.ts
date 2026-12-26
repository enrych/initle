import { describe, expect, it } from "vitest";
import { timeLeft } from "../src/features/invites/invites";
import { lastSeenLabel } from "../src/features/friends/social";

const MIN = 60_000;

describe("lastSeenLabel", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("is empty for a player never seen", () => expect(lastSeenLabel(0, now)).toBe(""));
  it("says active now under two minutes", () => expect(lastSeenLabel(now - 119_000, now)).toBe("active now"));
  it("counts minutes, hours and days", () => {
    expect(lastSeenLabel(now - 12 * MIN, now)).toBe("active 12m ago");
    expect(lastSeenLabel(now - 3 * 60 * MIN, now)).toBe("active 3h ago");
    expect(lastSeenLabel(now - 2 * 24 * 60 * MIN, now)).toBe("active 2d ago");
  });
});

describe("timeLeft", () => {
  it("rounds up to whole minutes from a minute", () => expect(timeLeft(4 * MIN + 1_000, 0)).toBe("5m left"));
  it("counts seconds under a minute", () => expect(timeLeft(30_000, 0)).toBe("30s left"));
  it("never goes below zero", () => expect(timeLeft(0, 5_000)).toBe("0s left"));
});
