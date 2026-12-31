// The owner's settings for which initials are played and whether typos are corrected (the settings table, edited in the D1 console). Each is declared
// once here with its type and limits, and checked on every read: a value mistyped in the console stops the draw with
// an error rather than serve games the owner didn't mean.
import { inArray, settings, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { z } from "zod";

const GameSettings = z.strictObject({
  /** An entity is well known from this many English Wikipedia views a year. */
  well_known_min_views: z.number().int().min(0),
  /** Initials are drawn only when at least this many well-known entities have an alias under them. */
  playable_min_well_known: z.number().int().min(1),
  /** Whether an entry that names nothing may be offered a correction (its initials' well-known spellings are loaded in the background). */
  typo_suggestions_enabled: z.boolean(),
});
export type GameSettings = z.infer<typeof GameSettings>;
/** The settings that decide which initials are playable. */
export type PlayableSettings = Pick<GameSettings, "well_known_min_views" | "playable_min_well_known">;

const SETTING_NAMES = GameSettings.keyof().options;

/** The settings' rows: one per setting, read in the batch that needs them. */
export const readGameSettings = (orm: Database) => orm.select({ name: settings.name, value: settings.value }).from(settings).where(inArray(settings.name, SETTING_NAMES));

/**
 * A setting's value inside another query, for a read that needs it in the same D1 trip. Not checked here: every draw
 * checks the settings (parseGameSettings), so no game is played on a value out of its limits.
 */
export const settingValueSql = (name: keyof GameSettings) => sql`(SELECT ${settings.value} ->> '$' FROM ${settings} WHERE ${settings.name} = ${name})`;

/** Whether an entry that names nothing may be offered a correction: one D1 trip. */
export async function areTypoSuggestionsEnabled(orm: Database): Promise<boolean> {
  return parseGameSettings(await readGameSettings(orm)).typo_suggestions_enabled;
}

/** The settings in their rows, or an error naming what is missing or out of its limits. */
export function parseGameSettings(rows: readonly { name: string; value: string }[]): GameSettings {
  const values = Object.fromEntries(rows.map((row) => [row.name, JSON.parse(row.value) as unknown]));
  const parsed = GameSettings.safeParse(values);
  if (!parsed.success) throw new Error(`The settings table is out of its limits: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
