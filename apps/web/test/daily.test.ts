// The Daily on this device: the entries it keeps across a reload, what it shares, and the streak it shows after a game.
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
    share: await import("../src/features/daily/daily-share"),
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

describe("the share", () => {
  const FILM = { entityId: 3, alias: "Bad Boys", entityClass: "film", receipt: "bad-boys-receipt" };
  const names = [BAD_BUNNY, FILM, BIG_BEN, FILM, BAD_BUNNY, FILM].map((name, i) => ({ ...name, entityId: 10 + i }));

  it("is the Daily's number, a blank tile per initial, the count with one emoji per name by kind, commonest first, and the streak", async () => {
    const { share } = await load();
    expect(share.dailyShareText({ day: 57, initials: "BB", found: names, streak: 4 })).toBe("Initle #57 ⬜⬜ · 6 names 🎬🎬🎬👤👤🏛️ · 🔥 4");
  });

  it("says 1 name, and 0 names without emoji", async () => {
    const { share } = await load();
    expect(share.dailyShareText({ day: 57, initials: "JRRT", found: [BIG_BEN], streak: 1 })).toBe("Initle #57 ⬜⬜⬜⬜ · 1 name 🏛️ · 🔥 1");
    expect(share.dailyShareText({ day: 57, initials: "BB", found: [], streak: 12 })).toBe("Initle #57 ⬜⬜ · 0 names · 🔥 12");
  });

  it("never shows the initials nor names what was found", async () => {
    const { share } = await load();
    const text = share.dailyShareText({ day: 57, initials: "QZ", found: names, streak: 4 });
    expect(text).not.toMatch(/[QZ]/);
    for (const name of names) expect(text).not.toContain(name.alias);
  });

  it("links my friend link naming the Daily, whose preview is my result; the Daily's page before my profile loads", async () => {
    const { share } = await load();
    expect(share.dailyShareUrl("ABC123", 57)).toBe(`${location.origin}/f/ABC123?daily=57`);
    expect(share.dailyShareUrl(null, 57)).toBe(`${location.origin}/daily`);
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
