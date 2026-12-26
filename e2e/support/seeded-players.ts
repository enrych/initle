// Players the default Worker's D1 holds before the Worker starts (global setup writes them: no other process may
// write a Worker's D1 once it runs). Each has a streak a test needs.
// TODO(#192): earn the streaks by playing the Daily, and drop the seed.
import { dayDate, dayNumber } from "@initle/core";
import { randomBytes } from "node:crypto";
import { TEST_NOW } from "./workers";

export type SeededPlayer = {
  token: string;
  friendCode: string;
  name: string;
  timeZone: string | null;
  /** Null: has never played a Daily. */
  streak: { days: number; lastPlayedDate: string } | null;
};

/** The date at TEST_NOW (noon UTC) in UTC, and where it is already tomorrow. */
const UTC_TODAY = dayNumber(Date.parse(TEST_NOW));
/** UTC+13 all year: at TEST_NOW it is already the next date there. */
export const AHEAD_ZONE = { name: "Pacific/Tongatapu", offset: "+13:00", today: UTC_TODAY + 1 };

// Set in the runner's process, which every test process inherits it from: all of them see the same tokens.
process.env.E2E_SEEDED_TOKENS ??= Array.from({ length: 6 }, () => randomBytes(16).toString("hex")).join(",");
const [atRisk, optedOut, noStreak, playedYesterday, playedToday, shown] = process.env.E2E_SEEDED_TOKENS.split(",") as [string, string, string, string, string, string];

const inAheadZone = (token: string, friendCode: string, name: string, streak: SeededPlayer["streak"]): SeededPlayer => ({ token, friendCode, name, timeZone: AHEAD_ZONE.name, streak });
const inUtc = (token: string, friendCode: string, name: string, days: number, lastPlayedDay: number): SeededPlayer => ({ token, friendCode, name, timeZone: null, streak: { days, lastPlayedDate: dayDate(lastPlayedDay) } });

/** Each belongs to one spec, named in its comment: a test may change its own player, never another's. */
export const SEEDED_PLAYERS = {
  /** reminders.spec: three players in AHEAD_ZONE, two of whom played its today. */
  reminderAtRisk: inAheadZone(atRisk, "RMNDAA", "Ana", { days: 1, lastPlayedDate: dayDate(AHEAD_ZONE.today) }),
  reminderOptedOut: inAheadZone(optedOut, "RMNDBB", "Bo", { days: 1, lastPlayedDate: dayDate(AHEAD_ZONE.today) }),
  reminderNoStreak: inAheadZone(noStreak, "RMNDCC", "Cy", null),
  /** streak.spec: a streak still to keep today, and one kept today. */
  playedYesterday: inUtc(playedYesterday, "STRKAA", "Yara", 4, UTC_TODAY - 1),
  playedToday: inUtc(playedToday, "STRKBB", "Tess", 2, UTC_TODAY),
  /** friends.spec: the longest streak on the global board, until its test hides it. */
  longestStreak: inUtc(shown, "STRKCC", "Lena", 40, UTC_TODAY),
} satisfies Record<string, SeededPlayer>;
