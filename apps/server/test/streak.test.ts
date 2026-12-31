// A streak counts the consecutive dates on which a player started the Daily, on the player's own calendar (#91, #168),
// computed from their games (daily/streak.ts, #272).
import { dateDay, dayDate, localDay } from "@initle/core";
import { describe, expect, it } from "vitest";
import { liveStreak, loadStreak, streakOnOwnDate } from "../src/daily/streak";
import { addDailyGame, db, makePlayer, orm } from "./helpers";

/** The player starts the Daily of their today at the instant `iso`, in `zone`. Their day, and their streak right after. */
async function playAt(iso: string, zone: string, playerId: number) {
  const now = Date.parse(iso);
  const day = localDay(zone, now);
  const played = await db.prepare("SELECT 1 FROM daily_games WHERE player_id = ? AND daily_date = ?").bind(playerId, dayDate(day)).first();
  if (!played) await addDailyGame(playerId, day, now);
  return { day, streak: streakOnOwnDate(await loadStreak(orm, playerId), zone, now) };
}

/** The streak the player is shown at `iso` in `zone`, before playing. */
const shownAt = async (iso: string, zone: string, playerId: number) => streakOnOwnDate(await loadStreak(orm, playerId), zone, Date.parse(iso));

describe("starting the Daily moves the streak", () => {
  it("India: the day changes at midnight IST (18:30 UTC), not 05:30", async () => {
    const { player } = await makePlayer();
    // 00:30 IST on 2027-02-11 (still 2027-02-10 in UTC), then 00:30 IST the next day.
    expect(await playAt("2027-02-10T19:00:00Z", "Asia/Kolkata", player.id)).toEqual({ day: dateDay("2027-02-11"), streak: 1 });
    expect(await playAt("2027-02-11T19:00:00Z", "Asia/Kolkata", player.id)).toEqual({ day: dateDay("2027-02-12"), streak: 2 });
  });

  it("Los Angeles: two local days two hours apart (23:00 and 01:00) make a streak of 2", async () => {
    const { player } = await makePlayer();
    expect(await playAt("2027-02-21T07:00:00Z", "America/Los_Angeles", player.id)).toEqual({ day: dateDay("2027-02-20"), streak: 1 });
    expect(await playAt("2027-02-21T09:00:00Z", "America/Los_Angeles", player.id)).toEqual({ day: dateDay("2027-02-21"), streak: 2 });
  });

  it("across DST changes (New York: a 23-hour and a 25-hour day)", async () => {
    const { player } = await makePlayer();
    // 23:30 EST Sat 13 Mar 2027, 23:30 EDT Sun 14 Mar (clocks went forward that night), 00:30 EDT Mon 15 Mar.
    expect((await playAt("2027-03-14T04:30:00Z", "America/New_York", player.id)).streak).toBe(1);
    expect(await playAt("2027-03-15T03:30:00Z", "America/New_York", player.id)).toEqual({ day: dateDay("2027-03-14"), streak: 2 });
    expect(await playAt("2027-03-15T04:30:00Z", "America/New_York", player.id)).toEqual({ day: dateDay("2027-03-15"), streak: 3 });
    // Fall back (Sun 7 Nov 2027): 00:30 EDT Sat 6 Nov, then 23:30 EST Sun 7 Nov, 25 h of local day later.
    const { player: other } = await makePlayer();
    expect((await playAt("2027-11-06T04:30:00Z", "America/New_York", other.id)).streak).toBe(1);
    expect(await playAt("2027-11-08T04:30:00Z", "America/New_York", other.id)).toEqual({ day: dateDay("2027-11-07"), streak: 2 });
  });

  it("a skipped local day breaks it: the shown streak is 0 once a day is missed, and the next play starts at 1", async () => {
    const { player } = await makePlayer();
    await playAt("2027-04-01T12:00:00Z", "Europe/London", player.id);
    expect((await playAt("2027-04-02T12:00:00Z", "Europe/London", player.id)).streak).toBe(2);
    // The 3rd is skipped.
    expect(await shownAt("2027-04-04T08:00:00Z", "Europe/London", player.id)).toBe(0);
    expect((await playAt("2027-04-04T12:00:00Z", "Europe/London", player.id)).streak).toBe(1);
    expect((await playAt("2027-04-05T12:00:00Z", "Europe/London", player.id)).streak).toBe(2);
    expect(await loadStreak(orm, player.id)).toEqual({ lastRun: 2, best: 2, lastDailyDate: "2027-04-05" });
  });

  it("a date counts once, however often it is opened", async () => {
    const { player } = await makePlayer();
    await playAt("2027-06-01T10:00:00Z", "UTC", player.id);
    await playAt("2027-06-02T10:00:00Z", "UTC", player.id);
    expect((await playAt("2027-06-02T22:00:00Z", "UTC", player.id)).streak).toBe(2);
  });

  it("a player flying west (Tokyo, then Honolulu) loses no date and counts none twice", async () => {
    const { player } = await makePlayer();
    expect(await playAt("2027-05-10T01:00:00Z", "Asia/Tokyo", player.id)).toEqual({ day: dateDay("2027-05-10"), streak: 1 });
    // Honolulu is still on the 9th: an earlier date, played as today, fills the day before the 10th.
    expect(await playAt("2027-05-10T05:00:00Z", "Pacific/Honolulu", player.id)).toEqual({ day: dateDay("2027-05-09"), streak: 2 });
    expect(await playAt("2027-05-11T12:00:00Z", "Pacific/Honolulu", player.id)).toEqual({ day: dateDay("2027-05-11"), streak: 3 });
  });

  it("keeps the best run, however the latest one goes", async () => {
    const { player } = await makePlayer();
    for (const date of ["2027-07-01", "2027-07-02", "2027-07-03", "2027-07-05"]) await addDailyGame(player.id, dateDay(date));
    expect(await loadStreak(orm, player.id)).toEqual({ lastRun: 1, best: 3, lastDailyDate: "2027-07-05" });
    expect(liveStreak(await loadStreak(orm, player.id), dateDay("2027-07-06"))).toBe(1);
    expect(liveStreak(await loadStreak(orm, player.id), dateDay("2027-07-07"))).toBe(0);
  });

  it("is none for a player who never played", async () => {
    const { player } = await makePlayer();
    expect(await loadStreak(orm, player.id)).toEqual({ lastRun: 0, best: 0, lastDailyDate: null });
  });
});
