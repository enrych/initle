import { AVATARS } from "@initle/core/client";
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

  it("repairs a saved avatar that is no longer offered once, and saves the repair", () => {
    localStorage.setItem("initle:identity", JSON.stringify({ token: "a".repeat(36), name: "Ada", avatar: "retired" }));
    const first = getIdentity();
    expect(AVATARS as readonly string[]).toContain(first.avatar);
    expect(getIdentity().avatar).toBe(first.avatar);
    expect(saved()).toEqual({ token: "a".repeat(36), name: "Ada", avatar: first.avatar });
  });

  it("replaces an unusable saved token once, and saves it, so every request is the same player", () => {
    localStorage.setItem("initle:identity", JSON.stringify({ token: "short", name: "Ada", avatar: AVATARS[0] }));
    const first = getIdentity();
    expect(first.token).not.toBe("short");
    expect(getIdentity().token).toBe(first.token);
    expect(saved().token).toBe(first.token);
  });

  it("leaves a sound saved identity as it is", () => {
    const sound = { token: "b".repeat(36), name: "Ada", avatar: AVATARS[1] };
    localStorage.setItem("initle:identity", JSON.stringify(sound));
    expect(getIdentity()).toEqual(sound);
  });
});
