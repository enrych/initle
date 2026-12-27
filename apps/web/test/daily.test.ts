// The Daily on this device: the entries it keeps across a reload, the share text, and the streak it shows after a game.
import type { Me } from "@initle/core/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlayEntry } from "../src/shared/play/play-session";
import { stubBrowser } from "./browser";

const BIG_BEN = { nameId: 1, name: "Big Ben", spelling: "Big Ben", receipt: "big-ben-receipt" };
const BAD_BUNNY = { nameId: 2, name: "Bad Bunny", spelling: "Bad Bunny", receipt: "bad-bunny-receipt" };
const found = (name: typeof BIG_BEN): PlayEntry => ({ text: name.name, result: "accepted", ...name });
const NOT_COUNTED: PlayEntry = { text: "Blue Banana", result: "not_counted", receipt: "banana-receipt" };
const AGAIN: PlayEntry = { text: "big ben", result: "already_found", nameId: 1, name: "Big Ben", spelling: "Big Ben" };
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
    entries.keepDailyEntries(DAY, kept);
    expect(entries.resumeDailyEntries(DAY, [BIG_BEN])).toEqual(kept);
    expect(entries.resumeDailyEntries(DAY + 1, [])).toEqual([]);
  });

  it("follow the server's names found: one found on another device goes on top, one it doesn't have is dropped", async () => {
    const { entries } = await load();
    expect(entries.mergeFoundNames([NOT_COUNTED, found(BIG_BEN)], [BAD_BUNNY])).toEqual([found(BAD_BUNNY), NOT_COUNTED]);
  });

  it("are the server's names found, newest first, on a device that kept none", async () => {
    const { entries } = await load();
    expect(entries.resumeDailyEntries(DAY, [BIG_BEN, BAD_BUNNY])).toEqual([found(BAD_BUNNY), found(BIG_BEN)]);
  });
});

describe("the share text", () => {
  it("is the Daily's number, its initials and the count", async () => {
    const { share } = await load();
    const names = Array.from({ length: 14 }, (_, i) => ({ ...BIG_BEN, nameId: i }));
    expect(share.dailyShareText({ day: 57, initials: "RP", found: names })).toBe("Initle #57 · R P · 14 names");
    expect(share.dailyShareText({ day: 57, initials: "JRRT", found: [BIG_BEN] })).toBe("Initle #57 · J R R T · 1 name");
    expect(share.dailyShareText({ day: 57, initials: "BB", found: [] })).toBe("Initle #57 · B B · 0 names");
  });
});

describe("after a Daily", () => {
  it("the player's streak is the one the server counted, played today", async () => {
    const { streak, player } = await load();
    const me: Me = { id: "ABC123", name: "Ana", avatar: { kind: "emoji", emoji: "🦊" }, showPhoto: true, hidden: false, reminders: true, today: DAY, msLeftToday: 3_600_000, streak: 4, best: 4, lastPlayedDay: DAY - 1 };
    player.rememberPlayer(me);
    streak.rememberDailyPlayed({ day: DAY, streak: 5, best: 5 });
    expect(player.cachedMe()).toEqual({ ...me, streak: 5, best: 5, lastPlayedDay: DAY });
    expect(streak.streakStatusOf(player.cachedMe())).toEqual({ streak: 5, playedToday: true, atRisk: false });
  });
});
