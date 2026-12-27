import type { Me } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

// The streak belongs to the account, not the device: the server's copy is the only one shown, on the server's date.
const DAY = 130;
const meOn = (today: number, streak: number, lastPlayedDay: number | null): Pick<Me, "today" | "streak" | "lastPlayedDay"> => ({ today, streak, lastPlayedDay });

async function load() {
  vi.resetModules();
  return import("../src/features/daily/streak");
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("streak", () => {
  it("is at risk until the server's today's Daily is played, and played once it is", async () => {
    const streak = await load();
    expect(streak.streakStatusOf(meOn(DAY, 6, DAY - 1))).toEqual({ streak: 6, playedToday: false, atRisk: true });
    expect(streak.streakStatusOf(meOn(DAY, 7, DAY))).toEqual({ streak: 7, playedToday: true, atRisk: false });
  });

  it("is the server's streak on its today: a lapsed one is none", async () => {
    const streak = await load();
    expect(streak.streakStatusOf(meOn(DAY, 0, DAY - 2))).toEqual({ streak: 0, playedToday: false, atRisk: false });
  });

  it("is none without a player, and before a first Daily", async () => {
    const streak = await load();
    const none = { streak: 0, playedToday: false, atRisk: false };
    expect(streak.streakStatusOf(null)).toEqual(none);
    expect(streak.streakStatusOf(meOn(DAY, 0, null))).toEqual(none);
  });

  it("drops the device copy older builds kept", async () => {
    localStorage.setItem("initle:daily:record", JSON.stringify({ streak: 4 }));
    const streak = await load();
    streak.forgetDeviceStreakCopy();
    expect(localStorage.getItem("initle:daily:record")).toBeNull();
  });
});
