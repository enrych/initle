import type { Me } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubBrowser } from "./browser";

const ME: Me = { id: "ABC234", name: "Ada", photoUrl: null, today: 130, msLeftToday: 3_600_000, streak: 0, best: 0, lastDailyDay: null };
/** Where earlier builds kept the player: while an avatar was only an emoji, then while it was an emoji or a photo. */
const EARLIER_KEYS = ["initle:me", "initle:me:2"];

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

  it("is never read from where earlier builds kept it, and those copies are dropped at startup", async () => {
    for (const key of EARLIER_KEYS) {
      const player = await startWith(key, { ...ME, avatar: { kind: "emoji", emoji: "🦊" } });
      expect(player.cachedMe()).toBeNull();
      player.forgetPlayerSavedByEarlierBuilds();
      expect(localStorage.getItem(key)).toBeNull();
    }
  });
});

describe("the player's date", () => {
  it("is asked of the server again when it ends there, so the new day's streak shows after midnight", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("addEventListener", () => {});
    const answers: Me[] = [
      { ...ME, today: 130, msLeftToday: 60_000, streak: 3, lastDailyDay: 130 },
      { ...ME, today: 131, msLeftToday: 86_400_000, streak: 3, lastDailyDay: 130 },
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

describe("saving the profile of a device that never picked a name", () => {
  it("keeps the name the server gave its player, and plays under it from now on", async () => {
    vi.stubGlobal("addEventListener", () => {});
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method === "POST" ? { ...ME, name: "Renamed" } : ME)));
    vi.stubGlobal("fetch", fetch);
    localStorage.setItem("initle:identity", JSON.stringify({ token: "a-device-token-of-its-own", name: "" }));
    vi.resetModules();
    const player = await import("../src/shared/player/player");
    const { getIdentity } = await import("../src/shared/player/identity");
    player.startPlayer();
    expect((await player.ensureProfile()).name).toBe(ME.name);
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toEqual([]);
    expect(getIdentity().name).toBe(ME.name);
  });
});
