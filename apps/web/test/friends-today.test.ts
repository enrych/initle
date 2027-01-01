import type { FriendRow } from "@initle/core/client";
import { describe, expect, it } from "vitest";
import { listFriendsToday, scoreLabel } from "../src/features/friends/social";

const row = (name: string, score: number | null, streak = 0, me = false): FriendRow => ({ id: name, name, photoUrl: null, me, lastSeen: 0, streak, best: streak, score });

describe("today's Daily among friends", () => {
  it("ranks the highest score first, then those still to finish, each by streak and then name; only finished games have a place", () => {
    const listed = listFriendsToday([row("Cy", null, 9), row("Ana", 3), row("Bo", 7), row("Di", 3, 2), row("Ed", 0), row("Al", null, 9)]);
    expect(listed.map((r) => [r.name, r.rank])).toEqual([
      ["Bo", 1],
      ["Di", 2],
      ["Ana", 3],
      ["Ed", 4],
      ["Al", null],
      ["Cy", null],
    ]);
  });

  it("keeps me in my place when I'm placed past the limit, as the last row", () => {
    const rows = [row("Ana", 9), row("Bo", 8), row("Cy", 7), row("Me", 1, 0, true)];
    expect(listFriendsToday(rows, 2).map((r) => [r.name, r.rank])).toEqual([
      ["Ana", 1],
      ["Me", 4],
    ]);
    expect(listFriendsToday(rows, 4).map((r) => r.name)).toEqual(["Ana", "Bo", "Cy", "Me"]);
  });

  it("labels a finished game by its names, and one not finished as not yet", () => {
    expect([scoreLabel(14), scoreLabel(1), scoreLabel(0), scoreLabel(null)]).toEqual(["14 names", "1 name", "0 names", "Not yet"]);
  });
});
