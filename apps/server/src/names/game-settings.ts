// The owner's settings for which initials are played and how long a Daily lasts (both by the Daily's day of the week),
// which entities an entry may name, and whether typos are corrected (the settings table, edited in the D1 console). Each is declared once here with its
// type and limits, and checked on every read: a value mistyped in the console stops what reads it with an error rather
// than serve games the owner didn't mean. An isolate reads the rows at most once per SETTINGS_TTL_MS.
import { type LettersRange, MINUTE_MS, PICKABLE_LETTERS, WEEKDAYS, weekdayOf } from "@initle/core";
import { DAILY_SECONDS, inArray, settings, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";
import { z } from "zod";
import { TtlCache } from "../platform/ttl-cache";

/** How long an isolate keeps the settings' rows: a change made in the D1 console applies within it. */
export const SETTINGS_TTL_MS = MINUTE_MS;

const DAILY_DIFFICULTIES = ["easy", "hard"] as const;
type DailyDifficulty = (typeof DAILY_DIFFICULTIES)[number];

const LettersSetting = z.number().int().min(PICKABLE_LETTERS.min).max(PICKABLE_LETTERS.max);
const WellKnownCountSetting = z.number().int().min(1);
const DailySecondsSetting = z.number().int().min(DAILY_SECONDS.min).max(DAILY_SECONDS.max);

const GameSettingValues = z.strictObject({
  /** An entity is well known from this many English Wikipedia views a year. */
  well_known_min_views: z.number().int().min(0),
  /** A room's or Solo's initials are drawn only when at least this many well-known entities have an alias under them. */
  playable_min_well_known: WellKnownCountSetting,
  /** Whether an entry that names nothing may be offered a correction (its initials' well-known spellings are loaded in the background). */
  typo_suggestions_enabled: z.boolean(),
  /** An entry counts for an entity, or is corrected to it, only from this many English Wikipedia views a year; one added by hand (no views) always. */
  answer_min_views: z.number().int().min(0),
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
  /** How long a game of an easy Daily lasts, read when the game starts. */
  daily_easy_seconds: DailySecondsSetting,
  /** How long a game of a hard Daily lasts, read when the game starts. */
  daily_hard_seconds: DailySecondsSetting,
});
export type GameSettings = z.infer<typeof GameSettingValues>;

/** What checking an entry reads, of every setting's row. */
const EntrySettings = z.object({ typo_suggestions_enabled: GameSettingValues.shape.typo_suggestions_enabled, answer_min_views: GameSettingValues.shape.answer_min_views });
export type EntrySettings = z.infer<typeof EntrySettings>;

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

/** What makes a room's or Solo's initials playable. */
export const gamePlayableBar = (values: GameSettings): PlayableBar => ({ minViews: values.well_known_min_views, minWellKnown: values.playable_min_well_known, maxWellKnown: null });

/** The pool the Daily of `date` is drawn from: the hard one on a hard weekday, else the easy one. */
export const dailyPoolOn = (values: GameSettings, date: string): DailyPool => dailyPoolOf(values, dailyDifficultyOn(values, date));

/** How many seconds a game of the Daily of `date` started now lasts: its difficulty's length. */
export const dailySecondsOn = (values: GameSettings, date: string): number => values[`daily_${dailyDifficultyOn(values, date)}_seconds`];

const dailyDifficultyOn = (values: GameSettings, date: string): DailyDifficulty => (values.daily_hard_weekdays.includes(weekdayOf(date)) ? "hard" : "easy");

function dailyPoolOf(values: GameSettings, difficulty: DailyDifficulty): DailyPool {
  return {
    letters: { min: values[`daily_${difficulty}_min_letters`], max: values[`daily_${difficulty}_max_letters`] },
    playable: { minViews: values.well_known_min_views, minWellKnown: values[`daily_${difficulty}_min_well_known`], maxWellKnown: values[`daily_${difficulty}_max_well_known`] },
  };
}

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
