// well_known_min_views as the settings command writes it: a whole number of views a year, from 0 (the server's
// game-settings.ts limits).
import { WELL_KNOWN_MIN_VIEWS_SETTING, settings, sql } from "@initle/db";
import { statement } from "../sql-literals";

/** The <views> given, as a number: refused unless a whole number from 0. */
export function parseMinViews(text: string | undefined): number {
  const minViews = Number(text);
  if (!text || !Number.isSafeInteger(minViews) || minViews < 0) throw new Error("<views>: a whole number from 0.");
  return minViews;
}

export const minViewsSettingSql = (minViews: number): string =>
  statement(sql`UPDATE ${settings} SET value = ${JSON.stringify(minViews)} WHERE ${settings.name} = ${WELL_KNOWN_MIN_VIEWS_SETTING}`);
