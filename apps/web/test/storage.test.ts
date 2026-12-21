import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { store } from "../src/shared/storage/storage";
import { stubBrowser } from "./browser";

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("store", () => {
  it("keeps JSON values and gives the fallback for a missing key", () => {
    store.set("initle:x", { a: 1 });
    expect(store.get("initle:x", null)).toEqual({ a: 1 });
    expect(store.get("initle:missing", 7)).toBe(7);
    store.remove("initle:x");
    expect(store.get("initle:x", null)).toBeNull();
  });
  it("gives the fallback for a value that isn't JSON", () => {
    localStorage.setItem("initle:bad", "{nope");
    expect(store.get("initle:bad", "fallback")).toBe("fallback");
  });
  it("never throws when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    });
    expect(store.get("initle:x", 1)).toBe(1);
    expect(() => store.set("initle:x", 2)).not.toThrow();
    expect(() => store.remove("initle:x")).not.toThrow();
  });
});
