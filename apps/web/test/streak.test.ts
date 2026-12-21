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
  return { streak: await import("../src/lib/streak"), api: (await import("../src/lib/api")).api };
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("streak", () => {
  it("shows the account's streak from the server, whatever this device played", async () => {
    const { streak } = await load();
    const yesterday = streak.todayNumber(today) - 1;
    localStorage.setItem("initle:me", JSON.stringify({ id: "ABC123", name: "Ada", avatar: "🦊", hidden: false, reminders: true, streak: 6, best: 9, daily: record({ played: 12, wins: 10, streak: 6, best: 9, lastDay: yesterday }) }));
    expect(streak.streakStatus(today)).toEqual({ streak: 6, best: 9, playedToday: false, atRisk: true });
    expect(streak.getRecord()).toMatchObject({ played: 12, wins: 10, streak: 6, best: 9 });
  });

  it("is empty without an account", async () => {
    const { streak } = await load();
    expect(streak.streakStatus(today)).toEqual({ streak: 0, best: 0, playedToday: false, atRisk: false });
  });

  it("takes the record the server sends with the guess that finishes the Daily", async () => {
    const { streak, api } = await load();
    const day = streak.todayNumber();
    localStorage.setItem("initle:me", JSON.stringify({ id: "ABC123", name: "Ada", avatar: "🦊", hidden: false, reminders: true, streak: 2, best: 2, daily: record({ streak: 2, best: 2, lastDay: day - 1 }) }));
    const finished = record({ played: 3, wins: 3, streak: 3, best: 3, lastDay: day, dist: [3, 0, 0, 0, 0] });
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ done: true, solved: true, stage: 0, counted: true, record: finished }), { status: 200 }));
    await api.dailyGuess({ day, guess: "x", progress: null, made: 0 });
    expect(streak.updateRecord(day, 0)).toEqual(finished);
    expect(streak.streakStatus()).toMatchObject({ streak: 3, playedToday: true, atRisk: false });
  });
});
