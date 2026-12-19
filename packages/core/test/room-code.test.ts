import { describe, expect, it } from "vitest";
import { IDLE_TTL_DONE_MS, IDLE_TTL_PAUSED_MS, ROOM_CODE_LENGTH, ROOM_CODE_RE, idleTtlMs } from "../src/config";

describe("idleTtlMs", () => {
  it("frees lobby and finished rooms after 1 h, keeps mid-game pauses 6 h", () => {
    expect(idleTtlMs("lobby")).toBe(IDLE_TTL_DONE_MS);
    expect(idleTtlMs("final")).toBe(IDLE_TTL_DONE_MS);
    expect(IDLE_TTL_DONE_MS).toBe(3_600_000);
    for (const p of (["intro", "play", "write", "vote", "reveal", "scoreboard", "race"] as const)) expect(idleTtlMs(p)).toBe(IDLE_TTL_PAUSED_MS);
    expect(IDLE_TTL_PAUSED_MS).toBe(6 * 3_600_000);
  });
});

describe("ROOM_CODE_RE", () => {
  it("accepts 4- and 5-letter codes, rejects others", () => {
    expect(ROOM_CODE_LENGTH).toBeGreaterThanOrEqual(4);
    for (const ok of ["BCDF", "BCDFG"]) expect(ROOM_CODE_RE.test(ok)).toBe(true);
    for (const bad of ["BCD", "BCDFGH", "BCDA", "bcdf", ""]) expect(ROOM_CODE_RE.test(bad)).toBe(false);
  });
});
