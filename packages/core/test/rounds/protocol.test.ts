import { describe, expect, it } from "vitest";
import { RoundsSettingsMessage } from "../../src";

const accepts = (message: unknown) => RoundsSettingsMessage.safeParse(message).success;

describe("the host's settings message", () => {
  it("takes 3 to 10 rounds", () => {
    for (const roundCount of [3, 5, 10]) expect(accepts({ type: "settings", roundCount })).toBe(true);
    for (const roundCount of [2, 11, 4.5, "5", null]) expect(accepts({ type: "settings", roundCount })).toBe(false);
  });

  it("takes a round of 60, 90 or 120 seconds, nothing in between", () => {
    for (const roundMs of [60_000, 90_000, 120_000]) expect(accepts({ type: "settings", roundMs })).toBe(true);
    for (const roundMs of [0, 60, 75_000, 180_000, "90000"]) expect(accepts({ type: "settings", roundMs })).toBe(false);
  });

  it("takes either setting alone or both, and no field it doesn't know", () => {
    expect(RoundsSettingsMessage.parse({ type: "settings", roundCount: 7, roundMs: 120_000 })).toEqual({ type: "settings", roundCount: 7, roundMs: 120_000 });
    expect(accepts({ type: "settings" })).toBe(true);
    expect(accepts({ type: "settings", roundCount: 7, packs: ["movies"] })).toBe(false);
    expect(accepts({ type: "settings", roundCount: 7, playerId: "p1" })).toBe(false);
  });
});
