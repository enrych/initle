// The Daily on this device: the entries it keeps across a reload, the share text, and the streak it shows after a game.
import type { Me } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayEntry } from "../src/shared/play/play-session";
import { stubBrowser } from "./browser";

const BIG_BEN = { entityId: 1, alias: "Big Ben", entityClass: "building", receipt: "big-ben-receipt" };
const BAD_BUNNY = { entityId: 2, alias: "Bad Bunny", entityClass: "person", receipt: "bad-bunny-receipt" };
const found = (name: typeof BIG_BEN): PlayEntry => ({ text: name.alias, result: "accepted", ...name });
const NOT_COUNTED: PlayEntry = { text: "Blue Banana", result: "not_counted", receipt: "banana-receipt" };
const AGAIN: PlayEntry = { text: "big ben", result: "already_found", entityId: 1, alias: "Big Ben", entityClass: "building" };
const DAY = 130;

async function load() {
  vi.resetModules();
  return {
    entries: await import("../src/features/daily/daily-entries"),
    share: await import("../src/features/daily/share-text"),
    streak: await import("../src/features/daily/streak"),
    player: await import("../src/shared/player/player"),
  };
}

beforeEach(() => stubBrowser());
afterEach(() => vi.unstubAllGlobals());

describe("the entries this device keeps", () => {
  it("come back after a reload, for the same day's game only", async () => {
    const { entries } = await load();
    const kept = [AGAIN, NOT_COUNTED, found(BIG_BEN)];
    entries.keepDailyEntries(DAY, "BB", kept);
    expect(entries.resumeDailyEntries(DAY, "BB", [BIG_BEN])).toEqual(kept);
    expect(entries.resumeDailyEntries(DAY + 1, "BB", [])).toEqual([]);
  });

  it("are dropped when the day's initials were changed after they were kept", async () => {
    const { entries } = await load();
    entries.keepDailyEntries(DAY, "FE", [AGAIN, NOT_COUNTED]);
    expect(entries.resumeDailyEntries(DAY, "MS", [])).toEqual([]);
  });

  it("follow the server's names found: one found on another device goes on top, one it doesn't have is dropped", async () => {
    const { entries } = await load();
    expect(entries.mergeFoundNames([NOT_COUNTED, found(BIG_BEN)], [BAD_BUNNY])).toEqual([found(BAD_BUNNY), NOT_COUNTED]);
  });

  it("are the server's names found, newest first, on a device that kept none", async () => {
    const { entries } = await load();
    expect(entries.resumeDailyEntries(DAY, "BB", [BIG_BEN, BAD_BUNNY])).toEqual([found(BAD_BUNNY), found(BIG_BEN)]);
  });
});

describe("the share text", () => {
  it("is the Daily's number, its initials and the count", async () => {
    const { share } = await load();
    const names = Array.from({ length: 14 }, (_, i) => ({ ...BIG_BEN, entityId: i }));
    expect(share.dailyShareText({ day: 57, initials: "RP", found: names })).toBe("Initle #57 · R P · 14 names");
    expect(share.dailyShareText({ day: 57, initials: "JRRT", found: [BIG_BEN] })).toBe("Initle #57 · J R R T · 1 name");
    expect(share.dailyShareText({ day: 57, initials: "BB", found: [] })).toBe("Initle #57 · B B · 0 names");
  });
});

describe("after a Daily", () => {
  it("the player's streak is the one the server counted, played today", async () => {
    const { streak, player } = await load();
    const me: Me = { id: "ABC123", name: "Ana", photoUrl: null, today: DAY, msLeftToday: 3_600_000, streak: 4, best: 4, lastDailyDay: DAY - 1 };
    player.rememberPlayer(me);
    streak.rememberDailyPlayed({ day: DAY, streak: 5, best: 5 });
    expect(player.cachedMe()).toEqual({ ...me, streak: 5, best: 5, lastDailyDay: DAY });
    expect(streak.streakStatusOf(player.cachedMe())).toEqual({ streak: 5, playedToday: true, atRisk: false });
  });
});
