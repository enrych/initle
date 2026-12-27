import type { FriendRow } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { rankFriendsToday, todayLabel } from "../src/features/friends/social";

const row = (name: string, today: number | null, streak = 0): FriendRow => ({ id: name, name, avatar: { kind: "emoji", emoji: "🦊" }, me: false, lastSeen: 0, streak, best: streak, today });

describe("today's Daily among friends", () => {
  it("ranks most names first, then those still to finish, each by streak and then name", () => {
    const ranked = rankFriendsToday([row("Cy", null, 9), row("Ana", 3), row("Bo", 7), row("Di", 3, 2), row("Ed", 0), row("Al", null, 9)]);
    expect(ranked.map((r) => r.name)).toEqual(["Bo", "Di", "Ana", "Ed", "Al", "Cy"]);
  });

  it("labels a finished game by its names, and one not finished as not played", () => {
    expect([todayLabel(14), todayLabel(1), todayLabel(0), todayLabel(null)]).toEqual(["14 names", "1 name", "0 names", "Not played yet"]);
  });
});
