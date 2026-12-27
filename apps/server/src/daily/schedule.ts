// The Daily's schedule: each date's initials are picked from the playable ones ahead of time by the hourly job, so
// requests only read.
import { type RandomSource, ROUND_COUNT, cryptoRandom, dateDay, dayDate, earliestDayInUse } from "@initle/core";
import { database } from "@initle/db/d1";
import { PLAYABLE } from "../names/playable-initials-repo";
import { DAILIES } from "./dailies-repo";

/**
 * Days ahead of today (UTC) the job keeps picked on a large pool: production plays on through a job stalled for about
 * four weeks, and as Solo and room draws leave out every picked Daily, none is seen there in the weeks before it's played.
 */
const MOST_DAYS_AHEAD = 30;
/** The fewest days ahead, whatever the pool: UTC+14 is a day ahead of UTC from 10:00 UTC, and has its tomorrow picked. */
const FEWEST_DAYS_AHEAD = 2;
/** The dates picked before those ahead: yesterday (UTC; UTC-12 is still on it) and today. */
const DATES_BEFORE_AHEAD = 2;

/**
 * The same initials aren't the Daily again within this many days, the day a year later included, while more initials
 * than that are playable. With fewer, every one is used before any repeats.
 */
export const NO_REPEAT_DAYS = 365;

/**
 * A date's Daily. `not-ready`: it has none and none can be picked, as no initials are playable yet; the Daily's page
 * says so instead of failing.
 */
type DailyPick = { result: "picked"; initials: string } | { result: "not-ready" };

/**
 * The hourly job's step: give yesterday's (UTC) date, today's and the days ahead (daysAheadFor) their Daily, where they
 * have none. Without playable initials it picks none and logs an error, so the alert fires and the next run tries again.
 */
export async function pickDailiesAhead(db: D1Database, now: number, random: RandomSource = cryptoRandom): Promise<void> {
  const orm = database(db);
  const [[playable], unpicked] = await orm.batch([PLAYABLE.count(orm), DAILIES.datesWithout(orm, datesFrom(now, MOST_DAYS_AHEAD))]);
  const lastDate = datesFrom(now, daysAheadFor(playable!.count)).at(-1)!;
  for (const { daily_date } of unpicked.filter((unpickedDate) => unpickedDate.daily_date <= lastDate)) {
    const pick = await pickDaily(db, daily_date, random);
    if (pick.result === "not-ready") return console.error(`No playable initials: the Daily of ${daily_date} isn't picked`);
  }
}

/**
 * How many days ahead to keep picked with `playable` initials: as many as leave the most initials a game draws (a
 * room's most rounds) outside the picked Dailies, between FEWEST_DAYS_AHEAD and MOST_DAYS_AHEAD. Only a small pool, as
 * the dev and e2e seed's, picks fewer than the most.
 */
function daysAheadFor(playable: number): number {
  return Math.min(MOST_DAYS_AHEAD, Math.max(FEWEST_DAYS_AHEAD, playable - ROUND_COUNT.MAX - DATES_BEFORE_AHEAD));
}

/** UTC's yesterday at `now`, today and the `daysAhead` dates after it, in order. */
function datesFrom(now: number, daysAhead: number): string[] {
  return Array.from({ length: DATES_BEFORE_AHEAD + daysAhead }, (_, k) => dayDate(earliestDayInUse(now) + k));
}

/**
 * Give `date` its Daily, unless it has one: playable initials that weren't a Daily in the NO_REPEAT_DAYS before it,
 * at random; when every one was, the one longest unused. Returns the date's Daily, picked now or before.
 */
export async function pickDaily(db: D1Database, date: string, random: RandomSource = cryptoRandom): Promise<DailyPick> {
  const notSince = dayDate(dateDay(date) - NO_REPEAT_DAYS);
  const orm = database(db);
  const [, [daily]] = await orm.batch([DAILIES.pickLongestUnused(orm, date, notSince, random()), DAILIES.byDate(orm, date)]);
  return daily ? { result: "picked", initials: daily.initials } : { result: "not-ready" };
}
