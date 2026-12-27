import { type Me, emojiAvatar } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

const ME: Me = { id: "ABC234", name: "Ada", avatar: emojiAvatar("🦊"), showPhoto: true, hidden: false, reminders: true, today: 130, msLeftToday: 3_600_000, streak: 0, best: 0, lastPlayedDay: null };
/** Where the app kept the player while an avatar was only an emoji. */
const KEY_BEFORE_PHOTOS = "initle:me";

/** The app starting on a device whose storage holds `saved` under `key`. */
async function startWith(key: string, saved: unknown) {
  localStorage.setItem(key, JSON.stringify(saved));
  vi.resetModules();
  return import("../src/shared/player/player");
}

beforeEach(() => stubBrowser());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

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

describe("the player's date", () => {
  it("is asked of the server again when it ends there, so the new day's streak shows after midnight", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("addEventListener", () => {});
    const answers: Me[] = [
      { ...ME, today: 130, msLeftToday: 60_000, streak: 3, lastPlayedDay: 130 },
      { ...ME, today: 131, msLeftToday: 86_400_000, streak: 3, lastPlayedDay: 130 },
    ];
    const fetch = vi.fn(async () => new Response(JSON.stringify(answers.shift())));
    vi.stubGlobal("fetch", fetch);
    vi.resetModules();
    const player = await import("../src/shared/player/player");
    const { streakStatusOf } = await import("../src/features/daily/streak");
    player.startPlayer();
    await vi.advanceTimersByTimeAsync(0);
    expect(streakStatusOf(player.cachedMe())).toEqual({ streak: 3, playedToday: true, atRisk: false });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(streakStatusOf(player.cachedMe())).toEqual({ streak: 3, playedToday: false, atRisk: true });
  });
});
