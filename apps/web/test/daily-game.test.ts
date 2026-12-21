import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyPuzzle } from "@initle/core/client";
import { stubBrowser } from "./browser";

const archiveDay: DailyPuzzle = { day: 40, date: "2026-02-09", today: 41, pack: "Idioms", stages: 5, wordCount: 2, board: [] };
const savedGame = { day: 40, stage: 4, locked: [], board: [], hint: null, attempts: [], done: true, solved: false, answer: "Piece of cake" };

async function load() {
  vi.resetModules();
  return import("../src/features/daily/dailyGame");
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("a saved Daily game", () => {
  it("keeps its stats", async () => {
    const stats = { byStage: [1, 2, 0, 0, 1], failed: 3 };
    localStorage.setItem("initle:daily:40", JSON.stringify({ ...savedGame, stats }));
    expect((await load()).loadDayState(archiveDay).stats).toEqual(stats);
  });

  it("drops stats saved in the shape before byStage, keeping the rest of the game", async () => {
    localStorage.setItem("initle:daily:40", JSON.stringify({ ...savedGame, stats: { s0: 1, s1: 0, s2: 0, s3: 0, s4: 0, failed: 2 } }));
    const state = (await load()).loadDayState(archiveDay);
    expect(state.stats).toBeNull();
    expect(state).toMatchObject({ done: true, answer: "Piece of cake" });
  });
});
