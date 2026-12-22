import { type FriendRow } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { timeLeft } from "../src/features/invites/invites";
import { lastSeenLabel, rankFriends, resultLabel } from "../src/features/friends/social";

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

describe("resultLabel", () => {
  it("says when not played or still playing", () => {
    expect(resultLabel(null)).toBe("Not played yet");
    expect(resultLabel({ guesses: 1, solved: false, done: false, ms: null })).toBe("Playing…");
  });
  it("shows guesses for a solve and X for a miss", () => {
    expect(resultLabel({ guesses: 3, solved: true, done: true, ms: 1 }, 5)).toBe("3/5");
    expect(resultLabel({ guesses: 5, solved: false, done: true, ms: 1 }, 5)).toBe("X/5");
  });
});

describe("rankFriends", () => {
  const row = (name: string, today: FriendRow["today"], streak = 0): FriendRow => ({ id: name, name, avatar: "🦊", me: false, lastSeen: 0, streak, best: 0, today });
  it("puts solved first, then fewer guesses, then faster, then misses; unfinished rows by guesses so far", () => {
    const rows = [
      row("notPlayed", null),
      row("missed", { guesses: 5, solved: false, done: true, ms: 10 }),
      row("slow", { guesses: 2, solved: true, done: true, ms: 900 }),
      row("fast", { guesses: 2, solved: true, done: true, ms: 100 }),
      row("one", { guesses: 1, solved: true, done: true, ms: 5000 }),
      row("playing", { guesses: 1, solved: false, done: false, ms: null }),
    ];
    expect(rankFriends(rows).map((r) => r.name)).toEqual(["one", "fast", "slow", "missed", "playing", "notPlayed"]);
  });
  it("breaks ties by streak, then name, and leaves the input alone", () => {
    const rows = [row("b", null, 1), row("a", null, 1), row("c", null, 4)];
    expect(rankFriends(rows).map((r) => r.name)).toEqual(["c", "a", "b"]);
    expect(rows.map((r) => r.name)).toEqual(["b", "a", "c"]);
  });
});
