// The Daily's schedule: each date's initials are drawn from the playable ones and picked ahead by the hourly job, so
// requests only read.
import { dateDay, dayDate, dayNumber } from "@initle/core";
import { database } from "@initle/db/d1";
import { drawInitials } from "../names/initials-draw";
import { DAILIES } from "./dailies-repo";

/**
 * Dates the job keeps picked: yesterday (UTC; UTC-12 is still on it), today and the next 2, so even UTC+14 (a day
 * ahead of UTC from 10:00 UTC) has its today and tomorrow picked before it gets there.
 */
const AHEAD_DAYS = 2;
/** The same initials aren't the Daily again within this many days: the day a year later counts too. */
export const NO_REPEAT_DAYS = 365;
/**
 * Random playable initials tried per pick. A pick repeats inside the year only when every one of them was a Daily in
 * it: never while fewer than this many were, and about once in four billion picks when half of the playable initials
 * were. Then the one used longest ago repeats, so a pool smaller than a year goes round in turn.
 */
export const PICK_CANDIDATES = 32;

/**
 * A date's Daily. `not-ready`: it has none and none can be picked, as no initials are playable yet; the Daily's page
 * says so instead of failing.
 */
export type DailyPick = { result: "picked"; initials: string } | { result: "not-ready" };

/**
 * The hourly job's step: give yesterday's (UTC) date, today's and the next AHEAD_DAYS their Daily, where they have
 * none. Without playable initials it picks none and logs an error, so the alert fires and the next run tries again.
 */
export async function pickDailiesAhead(db: D1Database, now: number): Promise<void> {
  const dates = Array.from({ length: AHEAD_DAYS + 2 }, (_, ahead) => dayDate(dayNumber(now) - 1 + ahead));
  const unpicked = await DAILIES.datesWithout(database(db), dates);
  for (const { daily_date } of unpicked) {
    const pick = await pickDaily(db, daily_date);
    if (pick.result === "not-ready") return console.error(`No playable initials: the Daily of ${daily_date} isn't picked`);
  }
}

/**
 * Give `date` its Daily, unless it has one: random playable initials that weren't a Daily in the NO_REPEAT_DAYS
 * before it. Returns the date's Daily, picked now or before.
 */
export async function pickDaily(db: D1Database, date: string): Promise<DailyPick> {
  const draw = await drawInitials(db, PICK_CANDIDATES);
  const candidates = draw.result === "drawn" ? draw.initials : [];
  const notSince = dayDate(dateDay(date) - NO_REPEAT_DAYS);
  const orm = database(db);
  const [, [daily]] = await orm.batch([DAILIES.pickAmong(orm, date, candidates, notSince), DAILIES.byDate(orm, date)]);
  return daily ? { result: "picked", initials: daily.initials } : { result: "not-ready" };
}
