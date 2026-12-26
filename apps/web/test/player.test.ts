import { type Me, emojiAvatar } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

const ME: Me = { id: "ABC234", name: "Ada", avatar: emojiAvatar("🦊"), showPhoto: true, hidden: false, reminders: true, streak: 0, best: 0, lastPlayedDay: null };

/** The app starting on a device whose storage holds `saved` as its player. */
async function startWithSavedPlayer(saved: unknown) {
  localStorage.setItem("initle:me", JSON.stringify(saved));
  vi.resetModules();
  return import("../src/shared/player/player");
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("the player saved on this device", () => {
  it("is shown at once when the app starts", async () => {
    expect((await startWithSavedPlayer(ME)).cachedMe()).toEqual(ME);
  });

  it("reads as none when it was saved before an avatar could be a photo: its avatar is an emoji, not an avatar", async () => {
    expect((await startWithSavedPlayer({ ...ME, avatar: "🦊" })).cachedMe()).toBeNull();
  });
});
