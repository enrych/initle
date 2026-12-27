import { QueryBuilder, dailies, eq, playableInitials, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

export const DAILIES = {
  /** The Daily of `date`: a list of 0 or 1. */
  byDate: (orm: Database, date: string) => orm.select({ initials: dailies.initials }).from(dailies).where(eq(dailies.daily_date, date)),
  /** Which of `dates` have no Daily yet. */
  datesWithout: (orm: Database, dates: readonly string[]) =>
    orm
      .select({ daily_date: sql<string>`value` })
      .from(sql`json_each(${JSON.stringify(dates)})`)
      .where(sql`value NOT IN (SELECT ${dailies.daily_date} FROM ${dailies})`),
  /**
   * Make playable initials the Daily of `date`, unless the date has one: one of those that weren't a Daily on or
   * after `notSince`, each as likely (`random`, a number in [0, 1), picks which); when all were, the one whose last
   * time is longest ago. Reads every playable initials (D1 counts about 8 rows for each, with the sort): they are a few
   * thousand, and a date is picked once.
   */
  pickLongestUnused: (orm: Database, date: string, notSince: string, random: number) => {
    const lastSince = sql`(SELECT MAX(${dailies.daily_date}) FROM ${dailies} WHERE ${dailies.initials} = ${playableInitials.initials} AND ${dailies.daily_date} >= ${notSince})`;
    const playable = sql`SELECT ${playableInitials.initials} AS initials, ${playableInitials.draw_number} AS draw_number, ${lastSince} AS last_since FROM ${playableInitials}`;
    // Unused ones first, in a fixed order, so `random` times how many there are is the place of one of them; with
    // none unused that is the first place, the longest ago.
    const placed = sql`(
      SELECT initials, ROW_NUMBER() OVER (ORDER BY last_since ASC NULLS FIRST, draw_number) AS place, COUNT(*) FILTER (WHERE last_since IS NULL) OVER () AS unused
      FROM (${playable})
    )`;
    const pick = new QueryBuilder()
      .select({ daily_date: sql<string>`${date}`.as("daily_date"), initials: sql<string>`initials`.as("initials") })
      .from(placed)
      .where(sql`place = 1 + CAST(${random} * unused AS INTEGER)`);
    return orm.insert(dailies).select(pick).onConflictDoNothing();
  },
};
