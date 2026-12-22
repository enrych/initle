import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { calendarNow } from "../src/platform/calendar";

describe("calendarNow", () => {
  it("is the wall clock: wrangler.jsonc never sets TEST_NOW", () => {
    expect((env as Env).TEST_NOW).toBeUndefined();
    const before = Date.now();
    expect(calendarNow()).toBeGreaterThanOrEqual(before);
    expect(calendarNow()).toBeLessThanOrEqual(Date.now());
  });
});
