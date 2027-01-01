// The owner's settings for which initials are played (a Daily's by its day of the week) and whether typos are corrected (the settings table, edited in the D1 console). Each is declared
// once here with its type and limits, and checked on every read: a value mistyped in the console stops the draw with
// an error rather than serve games the owner didn't mean.
import { type LettersRange, PICKABLE_LETTERS, WEEKDAYS, weekdayOf } from "@initle/core";
import { inArray, settings, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { z } from "zod";

const DAILY_DIFFICULTIES = ["easy", "hard"] as const;
type DailyDifficulty = (typeof DAILY_DIFFICULTIES)[number];

const LettersSetting = z.number().int().min(PICKABLE_LETTERS.min).max(PICKABLE_LETTERS.max);
const WellKnownCountSetting = z.number().int().min(1);

const GameSettingValues = z.strictObject({
  /** An entity is well known from this many English Wikipedia views a year. */
  well_known_min_views: z.number().int().min(0),
  /** A room's or Solo's initials are drawn only when at least this many well-known entities have an alias under them. */
  playable_min_well_known: WellKnownCountSetting,
  /** Whether an entry that names nothing may be offered a correction (its initials' well-known spellings are loaded in the background). */
  typo_suggestions_enabled: z.boolean(),
  /** An easy Daily's initials: this many letters, and this many well-known entities with an alias under them (null: no maximum). */
  daily_easy_min_letters: LettersSetting,
  daily_easy_max_letters: LettersSetting,
  daily_easy_min_well_known: WellKnownCountSetting,
  daily_easy_max_well_known: WellKnownCountSetting.nullable(),
  /** A hard Daily's initials, as an easy one's. */
  daily_hard_min_letters: LettersSetting,
  daily_hard_max_letters: LettersSetting,
  daily_hard_min_well_known: WellKnownCountSetting,
  daily_hard_max_well_known: WellKnownCountSetting.nullable(),
  /** The days of the week whose Daily is hard, by the Daily's date; every other day's is easy. */
  daily_hard_weekdays: z.array(z.enum(WEEKDAYS)),
});
export type GameSettings = z.infer<typeof GameSettingValues>;

const GameSettings = GameSettingValues.superRefine((values, ctx) => {
  for (const difficulty of DAILY_DIFFICULTIES) {
    const pool = dailyPoolOf(values, difficulty);
    if (pool.letters.min > pool.letters.max) ctx.addIssue({ code: "custom", path: [`daily_${difficulty}_min_letters`], message: `More than daily_${difficulty}_max_letters` });
    const { minWellKnown, maxWellKnown } = pool.playable;
    if (maxWellKnown !== null && minWellKnown > maxWellKnown) ctx.addIssue({ code: "custom", path: [`daily_${difficulty}_min_well_known`], message: `More than daily_${difficulty}_max_well_known` });
  }
});

/** Initials are playable with at least `minWellKnown` entities of `minViews` views or more with a live alias under them, and at most `maxWellKnown` unless null. */
export type PlayableBar = { minViews: number; minWellKnown: number; maxWellKnown: number | null };

/** The initials a Daily of one difficulty is drawn from. */
export type DailyPool = { letters: LettersRange; playable: PlayableBar };

const SETTING_NAMES = GameSettingValues.keyof().options;

/** The settings' rows: one per setting, read in the batch that needs them. */
export const readGameSettings = (orm: Database) => readSettingRows(orm, SETTING_NAMES);

/**
 * A setting's value inside another query, for a read that needs it in the same D1 trip. Not checked here: every draw
 * checks the settings (parseGameSettings), so no game is played on a value out of its limits.
 */
export const settingValueSql = (name: keyof GameSettings) => sql`(SELECT ${settings.value} ->> '$' FROM ${settings} WHERE ${settings.name} = ${name})`;

/** What makes a room's or Solo's initials playable. */
export const gamePlayableBar = (values: GameSettings): PlayableBar => ({ minViews: values.well_known_min_views, minWellKnown: values.playable_min_well_known, maxWellKnown: null });

/** The pool the Daily of `date` is drawn from: the hard one on a hard weekday, else the easy one. */
export function dailyPoolOn(values: GameSettings, date: string): DailyPool {
  const difficulty = values.daily_hard_weekdays.includes(weekdayOf(date)) ? "hard" : "easy";
  return dailyPoolOf(values, difficulty);
}

function dailyPoolOf(values: GameSettings, difficulty: DailyDifficulty): DailyPool {
  return {
    letters: { min: values[`daily_${difficulty}_min_letters`], max: values[`daily_${difficulty}_max_letters`] },
    playable: { minViews: values.well_known_min_views, minWellKnown: values[`daily_${difficulty}_min_well_known`], maxWellKnown: values[`daily_${difficulty}_max_well_known`] },
  };
}

/** Whether an entry that names nothing may be offered a correction: one D1 trip, for that setting's row alone. */
export async function areTypoSuggestionsEnabled(orm: Database): Promise<boolean> {
  const rows = await readSettingRows(orm, ["typo_suggestions_enabled"]);
  return parseSettingRows(rows, GameSettingValues.pick({ typo_suggestions_enabled: true })).typo_suggestions_enabled;
}

/** The settings in their rows, or an error naming what is missing or out of its limits. */
export const parseGameSettings = (rows: readonly SettingRow[]): GameSettings => parseSettingRows(rows, GameSettings);

type SettingRow = { name: string; value: string };

const readSettingRows = (orm: Database, names: readonly (keyof GameSettings)[]) =>
  orm.select({ name: settings.name, value: settings.value }).from(settings).where(inArray(settings.name, names));

function parseSettingRows<Values>(rows: readonly SettingRow[], schema: z.ZodType<Values>): Values {
  const values = Object.fromEntries(rows.map((row) => [row.name, JSON.parse(row.value) as unknown]));
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new Error(`The settings table is out of its limits: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
