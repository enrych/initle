import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getIdentity } from "../src/shared/player/identity";
import { stubBrowser } from "./browser";

const saved = () => JSON.parse(localStorage.getItem("initle:identity")!);

beforeEach(() => {
  stubBrowser();
  vi.stubGlobal("indexedDB", undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe("getIdentity", () => {
  it("makes and saves a token once, then keeps it", () => {
    const first = getIdentity();
    expect(getIdentity().token).toBe(first.token);
    expect(saved().token).toBe(first.token);
  });

  it("replaces an unusable saved token once, and saves it, so every request is the same player", () => {
    localStorage.setItem("initle:identity", JSON.stringify({ token: "short", name: "Ada" }));
    const first = getIdentity();
    expect(first.token).not.toBe("short");
    expect(getIdentity().token).toBe(first.token);
    expect(saved().token).toBe(first.token);
  });

  it("leaves a sound saved identity as it is", () => {
    const sound = { token: "b".repeat(36), name: "Ada" };
    localStorage.setItem("initle:identity", JSON.stringify(sound));
    expect(getIdentity()).toEqual(sound);
  });
});
