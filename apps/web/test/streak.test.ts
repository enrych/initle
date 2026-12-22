import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

// The streak belongs to the account, not the device: the server's record is the only one shown.
const today = Date.parse("2026-12-20T15:00:00Z");
const record = (r: Partial<{ played: number; wins: number; streak: number; best: number; lastDay: number; dist: number[] }>) => ({
  played: 0,
  wins: 0,
  streak: 0,
  best: 0,
  lastDay: 0,
  dist: [0, 0, 0, 0, 0],
  ...r,
});

async function load() {
  vi.resetModules();
  return { streak: await import("../src/features/daily/streak"), player: await import("../src/shared/player/player"), api: (await import("../src/shared/api/api")).api };
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("streak", () => {
  it("is alive but at risk until today's Daily is played, and over after a missed day", async () => {
    const { streak } = await load();
    const day = streak.todayNumber(today);
    const sixDays = record({ played: 12, wins: 10, streak: 6, best: 9, lastDay: day - 1 });
    expect(streak.streakStatusOf(sixDays, day)).toEqual({ streak: 6, best: 9, playedToday: false, atRisk: true });
    expect(streak.streakStatusOf({ ...sixDays, streak: 7, lastDay: day }, day)).toEqual({ streak: 7, best: 9, playedToday: true, atRisk: false });
    expect(streak.streakStatusOf({ ...sixDays, lastDay: day - 2 }, day)).toEqual({ streak: 0, best: 9, playedToday: false, atRisk: false });
  });

  it("takes the record the server sends with the guess that finishes the Daily", async () => {
    localStorage.setItem("initle:me", JSON.stringify({ id: "ABC123", name: "Ada", avatar: "🦊", hidden: false, reminders: true, streak: 2, best: 2, daily: record({ streak: 2, best: 2 }) }));
    const { streak, player, api } = await load();
    const day = streak.todayNumber();
    const finished = record({ played: 3, wins: 3, streak: 3, best: 3, lastDay: day, dist: [3, 0, 0, 0, 0] });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ done: true, solved: true, stage: 0, counted: true, record: finished }), { status: 200 }));
    const result = await api.dailyGuess({ day, guess: "x", progress: null, made: 0 });
    expect(result.record).toEqual(finished);
    expect(player.cachedMe()?.daily).toEqual(finished);
    expect(JSON.parse(localStorage.getItem("initle:me")!).daily).toEqual(finished);
  });

  it("drops the device copy older builds kept", async () => {
    localStorage.setItem("initle:daily:record", JSON.stringify(record({ streak: 4 })));
    const { streak } = await load();
    streak.forgetDeviceStreakCopy();
    expect(localStorage.getItem("initle:daily:record")).toBeNull();
  });
});
