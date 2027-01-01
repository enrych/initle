// The owner's settings for which initials each difficulty level takes, which levels and how long a Daily is (by its day
// of the week), which entities an entry may name, whether typos are corrected, and when a stuck player is hinted (the
// settings table, edited in the D1 console). Each is declared once here with its type and limits, and checked on every
// read: a value mistyped in the console stops what reads it with an error rather than serve games the owner didn't
// mean. An isolate reads the rows at most once per SETTINGS_TTL_MS.
import { DIFFICULTY_LEVELS, type DifficultyLevel, LevelsInput, MINUTE_MS, WEEKDAYS, weekdayOf } from "@initle/core";
import { DAILY_SECONDS, inArray, settings, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { z } from "zod";
import { TtlCache } from "../platform/ttl-cache";

/** How long an isolate keeps the settings' rows: a change made in the D1 console applies within it. */
export const SETTINGS_TTL_MS = MINUTE_MS;

type DailyDifficulty = "easy" | "hard";

const WellKnownCountSetting = z.number().int().min(1);
const DailySecondsSetting = z.number().int().min(DAILY_SECONDS.min).max(DAILY_SECONDS.max);

const GameSettingValues = z.strictObject({
  /** An entity is well known from this many English Wikipedia views a year. */
  well_known_min_views: z.number().int().min(0),
  /** Each difficulty level's initials: this many well-known entities with an alias under them (max null: no maximum). */
  level_easy_min_well_known: WellKnownCountSetting,
  level_easy_max_well_known: WellKnownCountSetting.nullable(),
  level_medium_min_well_known: WellKnownCountSetting,
  level_medium_max_well_known: WellKnownCountSetting.nullable(),
  level_hard_min_well_known: WellKnownCountSetting,
  level_hard_max_well_known: WellKnownCountSetting.nullable(),
  level_impossible_min_well_known: WellKnownCountSetting,
  level_impossible_max_well_known: WellKnownCountSetting.nullable(),
  /** Whether an entry that names nothing may be offered a correction (its initials' well-known spellings are loaded in the background). */
  typo_suggestions_enabled: z.boolean(),
  /** An entry counts for an entity, or is corrected to it, only from this many English Wikipedia views a year; one added by hand (no views) always. */
  answer_min_views: z.number().int().min(0),
  /** The levels an easy Daily is drawn from. */
  daily_easy_levels: LevelsInput,
  /** The levels a hard Daily is drawn from. */
  daily_hard_levels: LevelsInput,
  /** The days of the week whose Daily is hard, by the Daily's date; every other day's is easy. */
  daily_hard_weekdays: z.array(z.enum(WEEKDAYS)),
  /** How long a game of an easy Daily lasts, read when the game starts. */
  daily_easy_seconds: DailySecondsSetting,
  /** How long a game of a hard Daily lasts, read when the game starts. */
  daily_hard_seconds: DailySecondsSetting,
  /** How far into a round, in every mode, a player with nothing counted is shown its stuck hint; read when the round starts. */
  stuck_hint_delay_seconds: z.number().int().min(1),
});
export type GameSettings = z.infer<typeof GameSettingValues>;

/** What checking an entry reads, of every setting's row. */
const EntrySettings = z.object({ typo_suggestions_enabled: GameSettingValues.shape.typo_suggestions_enabled, answer_min_views: GameSettingValues.shape.answer_min_views });
export type EntrySettings = z.infer<typeof EntrySettings>;

const GameSettings = GameSettingValues.superRefine((values, ctx) => {
  for (const level of DIFFICULTY_LEVELS) {
    const { min, max } = wellKnownRangeOf(values, level);
    if (max !== null && min > max) ctx.addIssue({ code: "custom", path: [`level_${level}_min_well_known`], message: `More than level_${level}_max_well_known` });
  }
});

/** Initials with `min` to `max` well-known entities under them, both included; max null: no maximum. */
export type WellKnownRange = { min: number; max: number | null };

/** Initials are playable with a count of entities of `minViews` views or more with a live alias under them in any of `ranges`. */
export type PlayableBar = { minViews: number; ranges: WellKnownRange[] };

const SETTING_NAMES = GameSettingValues.keyof().options;

const SETTINGS_KEY = "settings";
const settingRowsCache = new TtlCache<typeof SETTINGS_KEY, SettingRow[]>({ ttlMs: SETTINGS_TTL_MS, maxEntries: 1 });

/** Every setting, checked: an error naming what is missing or out of its limits. */
export async function loadGameSettings(orm: Database): Promise<GameSettings> {
  return parseSettingRows(await loadSettingRows(orm), GameSettings);
}

/** Drop this isolate's settings, so the next read goes to D1. */
export const forgetGameSettings = () => settingRowsCache.clear();

/**
 * A setting's value inside another query, for a read that needs it in the same D1 trip. Not checked here: every draw
 * checks the settings (loadGameSettings), so no game is played on a value out of its limits.
 */
export const settingValueSql = (name: keyof GameSettings) => sql`(SELECT ${settings.value} ->> '$' FROM ${settings} WHERE ${settings.name} = ${name})`;

/** What makes initials playable at any of `levels`: a room's or Solo's pick, or a Daily's. */
export const levelsPlayableBar = (values: GameSettings, levels: readonly DifficultyLevel[]): PlayableBar => ({
  minViews: values.well_known_min_views,
  ranges: levels.map((level) => wellKnownRangeOf(values, level)),
});

/** What makes initials playable for the Daily of `date`: its difficulty's levels, hard on a hard weekday, else easy. */
export const dailyPlayableBarOn = (values: GameSettings, date: string): PlayableBar => levelsPlayableBar(values, values[`daily_${dailyDifficultyOn(values, date)}_levels`]);

/** How many seconds a game of the Daily of `date` started now lasts: its difficulty's length. */
export const dailySecondsOn = (values: GameSettings, date: string): number => values[`daily_${dailyDifficultyOn(values, date)}_seconds`];

const dailyDifficultyOn = (values: GameSettings, date: string): DailyDifficulty => (values.daily_hard_weekdays.includes(weekdayOf(date)) ? "hard" : "easy");

const wellKnownRangeOf = (values: GameSettings, level: DifficultyLevel): WellKnownRange => ({
  min: values[`level_${level}_min_well_known`],
  max: values[`level_${level}_max_well_known`],
});

/** What checking an entry reads. Checked alone, so a Daily or draw setting out of its limits never stops an entry's check. */
export async function loadEntrySettings(orm: Database): Promise<EntrySettings> {
  return parseSettingRows(await loadSettingRows(orm), EntrySettings);
}

type SettingRow = { name: string; value: string };

/** The settings' rows, fresh within SETTINGS_TTL_MS; a failed read is never kept, so the next one goes to D1. */
const loadSettingRows = (orm: Database) =>
  settingRowsCache.getOrLoad(SETTINGS_KEY, async () => orm.select({ name: settings.name, value: settings.value }).from(settings).where(inArray(settings.name, SETTING_NAMES)));

function parseSettingRows<Values>(rows: readonly SettingRow[], schema: z.ZodType<Values>): Values {
  const values = Object.fromEntries(rows.map((row) => [row.name, JSON.parse(row.value) as unknown]));
  const parsed = schema.safeParse(values);
  if (!parsed.success) throw new Error(`The settings table is out of its limits: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
