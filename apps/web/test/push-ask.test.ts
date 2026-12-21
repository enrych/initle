import { DAY_MS } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAskDue, recordAsk, stopAsking } from "../src/features/notifications/push-ask";
import { stubBrowser } from "./browser";

const now = Date.parse("2026-12-20T12:00:00Z");

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("notification ask cadence", () => {
  it("is due the first time", () => expect(isAskDue(now)).toBe(true));
  it("waits a week between asks", () => {
    recordAsk(now);
    expect(isAskDue(now + 6 * DAY_MS)).toBe(false);
    expect(isAskDue(now + 7 * DAY_MS)).toBe(true);
  });
  it("stops after three asks", () => {
    for (let i = 0; i < 3; i++) recordAsk(now + i * 7 * DAY_MS);
    expect(isAskDue(now + 100 * DAY_MS)).toBe(false);
  });
  it("never asks again once notifications are on", () => {
    stopAsking(now);
    expect(isAskDue(now + 100 * DAY_MS)).toBe(false);
  });
  it("counts an older build's `true` as one ask made now", () => {
    localStorage.setItem("initle:notifyAsked", "true");
    expect(isAskDue(now)).toBe(false);
    expect(isAskDue(now + 7 * DAY_MS)).toBe(true);
  });
});
