import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetOldSoloRun } from "../src/features/solo/old-solo-run";
import { stubBrowser } from "./browser";

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

it("drops the run the Solo before 2.0 kept on the device, and nothing else", () => {
  localStorage.setItem("initle:solo", JSON.stringify({ packs: ["movies"], best: { score: 12 } }));
  localStorage.setItem("initle:identity", JSON.stringify({ token: "kept" }));
  forgetOldSoloRun();
  expect(localStorage.getItem("initle:solo")).toBeNull();
  expect(localStorage.getItem("initle:identity")).not.toBeNull();
});
