import { describe, expect, it } from "vitest";
import { UUID_V7_RE, uuidv7, uuidv7Time } from "../src/account";

describe("uuidv7", () => {
  it("is a lowercase 8-4-4-4-12 UUID", () => {
    expect(uuidv7()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("sets version 7 and the RFC 9562 variant", () => {
    for (let i = 0; i < 200; i++) {
      const id = uuidv7();
      const hex = id.replace(/-/g, "");
      expect(hex[12]).toBe("7");
      expect(parseInt(hex[16]!, 16) >> 2).toBe(0b10);
      expect(id).toMatch(UUID_V7_RE);
    }
  });

  it("starts with the 48-bit Unix ms timestamp", () => {
    const ms = Date.UTC(2026, 11, 19, 12, 34, 56, 789);
    const id = uuidv7(ms);
    const hex = ms.toString(16).padStart(12, "0");
    expect(id.slice(0, 13)).toBe(`${hex.slice(0, 8)}-${hex.slice(8)}`);
    expect(uuidv7Time(id)).toBe(ms);
  });

  it("sorts by time across milliseconds", () => {
    const base = Date.now();
    const ids = Array.from({ length: 50 }, (_, i) => uuidv7(base + i));
    expect([...ids].sort()).toEqual(ids);
  });

  it("does not repeat within one millisecond", () => {
    const ms = Date.now();
    expect(new Set(Array.from({ length: 10_000 }, () => uuidv7(ms))).size).toBe(10_000);
  });
});
