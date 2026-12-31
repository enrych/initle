// The owner's Daily for a date ahead (#272): a theme, a birthday, a viral moment. The draw never replaces a date's
// Daily, so a row written here is the Daily of its date.
import { dateDay, dayDate, latestDayInUse } from "@initle/core";
import { sql } from "@initle/db";
import { statement } from "../sql-literals";

/** The Daily the owner picked: a date no player is on yet, and the initials of it. */
export type DailyChoice = { date: string; initials: string };

/** What the database holds of a choice: the id of its initials (null: no such initials) and its date's games. */
export type ChoiceInDatabase = { initialsId: number | null; games: number };

const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;
const INITIALS_FORMAT = /^[A-Z]+$/;

/** The choice as typed, checked and normalised: initials in capitals, a real date after every player's today at `now`. */
export function parseDailyChoice(dateText: string, initialsText: string, now: number): DailyChoice {
  const date = dateText.trim();
  const initials = initialsText.trim().toUpperCase();
  if (!DATE_FORMAT.test(date) || dayDate(dateDay(date)) !== date) throw new Error(`"${dateText}" isn't a date written YYYY-MM-DD.`);
  if (!INITIALS_FORMAT.test(initials)) throw new Error(`"${initialsText}" aren't initials: letters only.`);
  const firstSettable = dayDate(latestDayInUse(now) + 1);
  if (date < firstSettable) throw new Error(`${date} is a date players are on or past: the first date that can be set is ${firstSettable}.`);
  return { date, initials };
}

/** Refuse a choice of initials no alias has, or of a date already played. */
export function requireSettable(choice: DailyChoice, found: ChoiceInDatabase): void {
  if (found.initialsId === null) throw new Error(`No initials ${choice.initials}: no alias has them.`);
  if (found.games > 0) throw new Error(`${choice.date} has ${found.games} games: its Daily can't change.`);
}

/**
 * The date's Daily, written or replaced. Guarded as the read before it was, so nothing is written for initials that
 * aren't there or a date played since: applied twice, the second does nothing new.
 */
export function setDailySql(choice: DailyChoice): string {
  return statement(
    sql`INSERT INTO dailies (daily_date, initials_id)
      SELECT ${choice.date}, id FROM initials WHERE initials = ${choice.initials} AND NOT EXISTS (SELECT 1 FROM daily_games WHERE daily_date = ${choice.date})
      ON CONFLICT (daily_date) DO UPDATE SET initials_id = excluded.initials_id`,
  );
}
