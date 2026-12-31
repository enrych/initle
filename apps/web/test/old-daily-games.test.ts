import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetOldDailyGames } from "../src/features/daily/old-daily-games";
import { stubBrowser } from "./browser";

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

it("drops the per-day games the Daily before 2.0 kept on the device, and nothing else", () => {
  localStorage.setItem("initle:daily:2001", JSON.stringify({ day: 2001, stage: 3 }));
  localStorage.setItem("initle:daily:2002", JSON.stringify({ day: 2002, stage: 0 }));
  localStorage.setItem("initle:daily:entries", JSON.stringify({ day: 2003 }));
  localStorage.setItem("initle:identity", JSON.stringify({ token: "kept" }));
  forgetOldDailyGames();
  expect(localStorage.getItem("initle:daily:2001")).toBeNull();
  expect(localStorage.getItem("initle:daily:2002")).toBeNull();
  expect(localStorage.getItem("initle:daily:entries")).not.toBeNull();
  expect(localStorage.getItem("initle:identity")).not.toBeNull();
});
