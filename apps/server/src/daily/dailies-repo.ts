import { QueryBuilder, dailies, eq, sql } from "@initle/db";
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
   * Make one of `candidates` the Daily of `date`, unless the date has one: the first that wasn't a Daily on or after
   * `notSince`; when all were, the one whose last time is longest ago. No candidates: nothing is written.
   */
  pickAmong: (orm: Database, date: string, candidates: readonly string[], notSince: string) => {
    const lastSince = sql`(SELECT MAX(${dailies.daily_date}) FROM ${dailies} WHERE ${dailies.initials} = value AND ${dailies.daily_date} >= ${notSince})`;
    const pick = new QueryBuilder()
      .select({ daily_date: sql<string>`${date}`.as("daily_date"), initials: sql<string>`value`.as("initials") })
      .from(sql`json_each(${JSON.stringify(candidates)})`)
      .orderBy(sql`${lastSince} ASC NULLS FIRST`, sql`key`)
      .limit(1);
    return orm.insert(dailies).select(pick).onConflictDoNothing();
  },
};
