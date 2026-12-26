import { type Me, emojiAvatar } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

const ME: Me = { id: "ABC234", name: "Ada", avatar: emojiAvatar("🦊"), showPhoto: true, hidden: false, reminders: true, streak: 0, best: 0, lastPlayedDay: null };
/** Where the app kept the player while an avatar was only an emoji. */
const KEY_BEFORE_PHOTOS = "initle:me";

/** The app starting on a device whose storage holds `saved` under `key`. */
async function startWith(key: string, saved: unknown) {
  localStorage.setItem(key, JSON.stringify(saved));
  vi.resetModules();
  return import("../src/shared/player/player");
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("the player saved on this device", () => {
  it("is shown at once when the app starts", async () => {
    vi.resetModules();
    const { ME_KEY } = await import("../src/shared/player/player");
    expect((await startWith(ME_KEY, ME)).cachedMe()).toEqual(ME);
  });

  it("is never read from where the app kept it before an avatar could be a photo, and that copy is dropped at startup", async () => {
    const player = await startWith(KEY_BEFORE_PHOTOS, { ...ME, avatar: "🦊" });
    expect(player.cachedMe()).toBeNull();
    player.forgetPlayerSavedBeforePhotos();
    expect(localStorage.getItem(KEY_BEFORE_PHOTOS)).toBeNull();
  });
});
