// Playing the Daily moves the streak (daily/streak.ts): it counts consecutive dates played, on the player's own
// calendar (#91, #168).
import { dateDay, dayDate, localDay } from "@initle/core";
import { describe, expect, it } from "vitest";
import { streakAfterPlaying } from "../src/daily/streak";
import { streakOnOwnDate } from "../src/players/player";
import { db, makePlayer, orm } from "./helpers";

type Streak = { current_streak: number; best_streak: number; last_daily_date: string | null; time_zone: string | null };

const streakRow = async (id: number) => (await db.prepare("SELECT current_streak, best_streak, last_daily_date, time_zone FROM players WHERE id = ?").bind(id).first<Streak>())!;

/** The player's game of the Daily of `day`, ended at `now`: what the batch that runs streakAfterPlaying has just written. */
async function endGame(playerId: number, day: number, now: number) {
  await db.batch([
    db.prepare("INSERT INTO dailies (daily_date, initials) VALUES (?, 'AB') ON CONFLICT DO NOTHING").bind(dayDate(day)),
    db.prepare("INSERT INTO daily_games (player_id, daily_date, started_at, ended_at, names_found) VALUES (?, ?, ?, ?, 0) ON CONFLICT DO NOTHING").bind(playerId, dayDate(day), now, now),
  ]);
}

/** The player plays the Daily of their today at the instant `iso`, in `zone`. Their day, and their streak right after. */
async function playAt(iso: string, zone: string, playerId: number) {
  const now = Date.parse(iso);
  const day = localDay(zone, now);
  await endGame(playerId, day, now);
  await streakAfterPlaying(orm, playerId, day, now);
  return { day, streak: streakOnOwnDate({ ...(await streakRow(playerId)), time_zone: zone }, now) };
}

/** The streak the player is shown at `iso` in `zone`, before playing. */
const shownAt = async (iso: string, zone: string, playerId: number) => streakOnOwnDate({ ...(await streakRow(playerId)), time_zone: zone }, Date.parse(iso));

describe("playing the Daily moves the streak", () => {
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
    expect(await streakRow(player.id)).toMatchObject({ current_streak: 2, best_streak: 2, last_daily_date: "2027-04-05" });
  });

  it("a date counts once, however often it is played", async () => {
    const { player } = await makePlayer();
    await playAt("2027-06-01T10:00:00Z", "UTC", player.id);
    await playAt("2027-06-02T10:00:00Z", "UTC", player.id);
    expect((await playAt("2027-06-02T22:00:00Z", "UTC", player.id)).streak).toBe(2);
  });

  it("a player flying west (Tokyo, then Honolulu) doesn't lose or double count a date", async () => {
    const { player } = await makePlayer();
    expect(await playAt("2027-05-10T01:00:00Z", "Asia/Tokyo", player.id)).toEqual({ day: dateDay("2027-05-10"), streak: 1 });
    // Honolulu is still on the 9th: an earlier date, played as today, leaves the streak as it is.
    expect(await playAt("2027-05-10T05:00:00Z", "Pacific/Honolulu", player.id)).toEqual({ day: dateDay("2027-05-09"), streak: 1 });
    expect(await playAt("2027-05-11T12:00:00Z", "Pacific/Honolulu", player.id)).toEqual({ day: dateDay("2027-05-11"), streak: 2 });
  });

  it("moves only for a game of the date that has ended", async () => {
    const { player } = await makePlayer();
    const now = Date.parse("2027-07-10T10:00:00Z");
    const day = dateDay("2027-07-10");
    await streakAfterPlaying(orm, player.id, day, now);
    expect(await streakRow(player.id)).toMatchObject({ current_streak: 0, last_daily_date: null });
    await endGame(player.id, day, now);
    await streakAfterPlaying(orm, player.id, day, now);
    expect(await streakRow(player.id)).toMatchObject({ current_streak: 1, last_daily_date: "2027-07-10" });
  });

  it("the best streak never goes down", async () => {
    const { player } = await makePlayer();
    await db.prepare("UPDATE players SET best_streak = 9 WHERE id = ?").bind(player.id).run();
    await playAt("2027-07-01T10:00:00Z", "UTC", player.id);
    expect(await streakRow(player.id)).toMatchObject({ current_streak: 1, best_streak: 9 });
  });
});

describe("the streak during the 2.0 deploy (migration 0038)", () => {
  const bothStreaks = async (id: number) =>
    (await db.prepare("SELECT current_streak, last_daily_date, cur_streak, last_played_date FROM players WHERE id = ?").bind(id).first())!;

  it("is copied to the previous Worker's columns when this release plays a date", async () => {
    const { player } = await makePlayer();
    await playAt("2027-08-01T10:00:00Z", "UTC", player.id);
    await playAt("2027-08-02T10:00:00Z", "UTC", player.id);
    expect(await bothStreaks(player.id)).toEqual({ current_streak: 2, last_daily_date: "2027-08-02", cur_streak: 2, last_played_date: "2027-08-02" });
  });

  it("follows a write by the previous Worker to its own columns", async () => {
    const { player } = await makePlayer();
    await db.prepare("UPDATE players SET cur_streak = 5, last_played_date = '2027-08-03' WHERE id = ?").bind(player.id).run();
    expect(await bothStreaks(player.id)).toEqual({ current_streak: 5, last_daily_date: "2027-08-03", cur_streak: 5, last_played_date: "2027-08-03" });
    await db.prepare("UPDATE players SET cur_streak = 6 WHERE id = ?").bind(player.id).run();
    expect(await bothStreaks(player.id)).toEqual({ current_streak: 6, last_daily_date: "2027-08-03", cur_streak: 6, last_played_date: "2027-08-03" });
  });
});
