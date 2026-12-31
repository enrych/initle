import type { FriendRow } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { rankFriendsToday, scoreLabel } from "../src/features/friends/social";

const row = (name: string, score: number | null, streak = 0): FriendRow => ({ id: name, name, photoUrl: null, me: false, lastSeen: 0, streak, best: streak, score });

describe("today's Daily among friends", () => {
  it("ranks the highest score first, then those still to finish, each by streak and then name", () => {
    const ranked = rankFriendsToday([row("Cy", null, 9), row("Ana", 3), row("Bo", 7), row("Di", 3, 2), row("Ed", 0), row("Al", null, 9)]);
    expect(ranked.map((r) => r.name)).toEqual(["Bo", "Di", "Ana", "Ed", "Al", "Cy"]);
  });

  it("labels a finished game by its names, and one not finished as not played", () => {
    expect([scoreLabel(14), scoreLabel(1), scoreLabel(0), scoreLabel(null)]).toEqual(["14 names", "1 name", "0 names", "Not played yet"]);
  });
});
