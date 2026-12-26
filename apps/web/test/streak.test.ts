import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

// The streak belongs to the account, not the device: the server's copy is the only one shown.
const today = Date.parse("2026-12-20T15:00:00Z");

async function load() {
  vi.resetModules();
  return import("../src/features/daily/streak");
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("streak", () => {
  it("is alive but at risk until today's Daily is played, and over after a missed day", async () => {
    const streak = await load();
    const day = streak.todayNumber(today);
    expect(streak.streakStatusOf({ streak: 6, lastPlayedDay: day - 1 }, day)).toEqual({ streak: 6, playedToday: false, atRisk: true });
    expect(streak.streakStatusOf({ streak: 7, lastPlayedDay: day }, day)).toEqual({ streak: 7, playedToday: true, atRisk: false });
    expect(streak.streakStatusOf({ streak: 6, lastPlayedDay: day - 2 }, day)).toEqual({ streak: 0, playedToday: false, atRisk: false });
  });

  it("is none without a player, and before a first Daily", async () => {
    const streak = await load();
    const none = { streak: 0, playedToday: false, atRisk: false };
    expect(streak.streakStatusOf(null, 50)).toEqual(none);
    expect(streak.streakStatusOf({ streak: 0, lastPlayedDay: null }, 50)).toEqual(none);
  });

  it("drops the device copy older builds kept", async () => {
    localStorage.setItem("initle:daily:record", JSON.stringify({ streak: 4 }));
    const streak = await load();
    streak.forgetDeviceStreakCopy();
    expect(localStorage.getItem("initle:daily:record")).toBeNull();
  });
});
