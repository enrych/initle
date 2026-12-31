// Players the default Worker's D1 holds before the Worker starts (global setup writes them: no other process may
// write a Worker's D1 once it runs). Each has a streak a test needs that playing can't earn: the Workers' calendar
// stands still at TEST_NOW, so a Daily played there makes a streak of one day (daily.spec plays for that one).
import { dayDate, dayNumber } from "@initle/core";
import { randomUUID } from "node:crypto";
import { TEST_NOW, signedTokenOf } from "./workers";

type Streak = { days: number; lastDailyDate: string };

export type SeededPlayer = {
  accountId: string;
  /** Signed for accountId, as the Worker hands it out. */
  token: string;
  friendCode: string;
  name: string;
  timeZone: string | null;
  /** Null: has never played a Daily. */
  streak: Streak | null;
};

/** The date at TEST_NOW (noon UTC) in UTC, and where it is already tomorrow. */
const UTC_TODAY = dayNumber(Date.parse(TEST_NOW));
/** UTC+13 all year: at TEST_NOW it is already the next date there. */
export const AHEAD_ZONE = { name: "Pacific/Tongatapu", offset: "+13:00", today: UTC_TODAY + 1 };

// Set in the runner's process, which every test process inherits it from: all of them see the same accounts.
process.env.E2E_SEEDED_ACCOUNTS ??= Array.from({ length: 5 }, () => randomUUID()).join(",");
const accounts = await Promise.all(process.env.E2E_SEEDED_ACCOUNTS.split(",").map(async (accountId) => ({ accountId, token: await signedTokenOf(accountId) })));
const [atRisk, notificationsOff, noStreak, playedYesterday, shown] = accounts as [Account, Account, Account, Account, Account];

type Account = Pick<SeededPlayer, "accountId" | "token">;

const inAheadZone = <S extends Streak | null>(account: Account, friendCode: string, name: string, streak: S) => ({ ...account, friendCode, name, timeZone: AHEAD_ZONE.name, streak });
const inUtc = (account: Account, friendCode: string, name: string, days: number, lastDailyDay: number) => ({ ...account, friendCode, name, timeZone: null, streak: { days, lastDailyDate: dayDate(lastDailyDay) } });

/** Each belongs to one spec, named in its comment: a test may change its own player, never another's. */
export const SEEDED_PLAYERS = {
  /** reminders.spec: three players in AHEAD_ZONE, two of whom played its today. */
  reminderAtRisk: inAheadZone(atRisk, "RMNDAA", "Ana", { days: 1, lastDailyDate: dayDate(AHEAD_ZONE.today) }),
  reminderNotificationsOff: inAheadZone(notificationsOff, "RMNDBB", "Bo", { days: 1, lastDailyDate: dayDate(AHEAD_ZONE.today) }),
  reminderNoStreak: inAheadZone(noStreak, "RMNDCC", "Cy", null),
  /** streak.spec: a streak still to keep today. */
  playedYesterday: inUtc(playedYesterday, "STRKAA", "Yara", 4, UTC_TODAY - 1),
  /** friends.spec: the longest streak on the global board. */
  longestStreak: inUtc(shown, "STRKCC", "Lena", 40, UTC_TODAY),
} satisfies Record<string, SeededPlayer>;
