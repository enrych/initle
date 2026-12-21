import { describe, expect, it } from "vitest";
import { mayCapture } from "../src/analytics";

const PROD = "initle.enry.ch";
const REAL = "https://eu.i.posthog.com";
const STAND_IN = "http://localhost:8796";
/** The Worker's vars: its PostHog host and the one host allowed to use the real one. */
const vars = (POSTHOG_HOST?: string, PRODUCTION_HOST?: string) => ({ POSTHOG_HOST, PRODUCTION_HOST });
const prod = (POSTHOG_HOST?: string) => vars(POSTHOG_HOST, PROD);

describe("mayCapture", () => {
  it("sends to the real PostHog from the production host", () => {
    expect(mayCapture(PROD, prod(REAL))).toBe(true);
    expect(mayCapture(PROD, prod(undefined))).toBe(true);
    expect(mayCapture(PROD, prod("https://us.i.posthog.com"))).toBe(true);
  });

  it("sends nothing to the real PostHog from any other host (default host included)", () => {
    for (const host of ["localhost", "127.0.0.1", "initle.someone.workers.dev", "staging.initle.enry.ch", "initle.enry.ch.evil.com", "evil-initle.enry.ch", "enry.ch", ""]) {
      expect(mayCapture(host, prod(REAL)), host).toBe(false);
      expect(mayCapture(host, prod(undefined)), host).toBe(false);
      expect(mayCapture(host, prod("https://posthog.com")), host).toBe(false);
    }
  });

  it("sends to a stand-in PostHog host from any host", () => {
    for (const host of [PROD, "localhost", "initle.someone.workers.dev", ""]) expect(mayCapture(host, prod(STAND_IN)), host).toBe(true);
  });

  it("fails closed without a PRODUCTION_HOST: nothing goes to the real PostHog, not even from an empty host", () => {
    for (const none of [undefined, ""]) for (const host of [PROD, "localhost", ""]) expect(mayCapture(host, vars(REAL, none)), `${host}/${none}`).toBe(false);
    expect(mayCapture("localhost", vars(STAND_IN, ""))).toBe(true);
  });

  it("is not fooled by lookalike PostHog hosts, and a malformed host sends nothing", () => {
    expect(mayCapture("localhost", prod("https://eu.i.posthog.com.evil.test"))).toBe(true); // not *.posthog.com: a stand-in
    expect(mayCapture("localhost", prod("https://notposthog.com"))).toBe(true);
    expect(mayCapture("localhost", prod("not a url"))).toBe(false);
  });
});
