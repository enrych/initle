// The Daily's calendar and clock: each player gets a new Daily at their own local midnight. A Daily belongs to a
// calendar date (the same for everyone); a player's "today" is that date in their IANA time zone, computed when
// needed, never stored. Real zones run from UTC-12 to UTC+14, so a local date is always within
// one day of the UTC date: anything else is refused (falls back to the UTC date).
import { setBounded } from "./collections";
import { DAY_MS, MINUTE_MS, SECOND_MS } from "./time";

/** How long a player has to play the Daily: one attempt, the same for everyone. */
export const DAILY_LENGTH_MS = 90 * SECOND_MS;

/** Day 1 is 2026-11-01 (UTC). */
export const DAILY_EPOCH = Date.UTC(2026, 10, 1);

export function dayNumber(at: number): number {
  return Math.floor((at - DAILY_EPOCH) / DAY_MS) + 1;
}

/** A Daily's calendar date (YYYY-MM-DD). */
export function dayDate(day: number): string {
  return new Date(DAILY_EPOCH + (day - 1) * DAY_MS).toISOString().slice(0, 10);
}

/** Formatters kept per zone: making one is the slow part. Enough for every IANA zone in use. */
const ZONE_FORMATS_MAX = 1_000;
const formats = new Map<string, Intl.DateTimeFormat>();

/** The formatter for a zone. Throws a RangeError for a zone Intl doesn't know. */
function formatIn(zone: string): Intl.DateTimeFormat {
  const cached = formats.get(zone);
  if (cached) return cached;
  const format = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  setBounded(formats, zone, format, ZONE_FORMATS_MAX);
  return format;
}

/** The wall clock in `zone` at `now`: its date (YYYY-MM-DD), hour (0-23) and minute. Null for a zone Intl doesn't know. */
export function wallClock(zone: string, now: number): { date: string; hour: number; minute: number } | null {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = formatIn(zone).formatToParts(now);
  } catch {
    return null;
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) % 24, minute: Number(get("minute")) };
}

/**
 * Today's Daily number for a player in `zone` (day 1 = 2026-11-01): the number of their local date. No zone, an
 * unknown one, or a date more than a day from UTC's: the UTC date's.
 */
export function localDay(zone: string | null | undefined, now = Date.now()): number {
  const utc = dayNumber(now);
  const wall = zone ? wallClock(zone, now) : null;
  if (!wall) return utc;
  const local = dayNumber(Date.parse(`${wall.date}T00:00:00Z`));
  return Math.abs(local - utc) <= 1 ? local : utc;
}

/** The earliest Daily number some player is on at `now`: a local date is never more than a day behind UTC's. */
export const earliestDayInUse = (now: number) => dayNumber(now) - 1;

/** The latest Daily number some player is on at `now`: a local date is never more than a day ahead of UTC's. */
export const latestDayInUse = (now: number) => dayNumber(now) + 1;

/** The Daily number of the date `date` (YYYY-MM-DD). */
export const dateDay = (date: string) => dayNumber(Date.parse(`${date}T00:00:00Z`));

/** The days of the week, Sunday first as Date counts them. */
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** The day of the week of the date `date` (YYYY-MM-DD). */
export const weekdayOf = (date: string): Weekday => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

/**
 * Milliseconds from `now` to the next midnight in `zone` (when that player's Daily changes). Found from the wall
 * clock, then corrected once for a DST change in between, so a 23- or 25-hour day comes out right.
 */
export function msToMidnight(zone: string, now: number): number {
  const wall = wallClock(zone, now);
  if (!wall) return msToMidnight("UTC", now);
  const elapsed = (wall.hour * 60 + wall.minute) * MINUTE_MS + (now % MINUTE_MS);
  let left = DAY_MS - elapsed;
  // A DST change before midnight moves it by up to an hour: step to the guess, see what the clock says, adjust.
  const there = wallClock(zone, now + left);
  if (there && there.date === wall.date) left += (24 * 60 - (there.hour * 60 + there.minute)) * MINUTE_MS;
  else if (there && (there.hour !== 0 || there.minute !== 0)) left -= (there.hour * 60 + there.minute) * MINUTE_MS;
  return left;
}

/** "3 h 12 m", "45 m", "under a minute": how long until the next Daily. */
export function untilText(ms: number): string {
  const mins = Math.floor(ms / MINUTE_MS);
  if (mins < 1) return "under a minute";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h} h ${m} m` : `${m} m`;
}

/** When today's Daily ends, in the player's own time: "New initials at midnight · in 3 h 12 m". */
export const resetText = (msLeft: number) => `New initials at midnight · in ${untilText(msLeft)}`;

/** The streak at risk, shown before playing: "Play today to keep your 6-day streak". */
export const streakAtRiskText = (streak: number) => `Play today to keep your ${streak}-day streak`;

/** The reminder push: "Your 6-day streak ends at midnight". */
export const reminderText = (streak: number) => `Your ${streak}-day streak ends at midnight`;
