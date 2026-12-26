import { chunk } from "@initle/core";
import { and, eq, playableInitials, playableSettings, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import type { PlayableBar } from "./index-queries";

/** The owner's settings, and when the playable initials were last rebuilt from them (null: a rebuild is asked for). */
export type PlayableSettings = PlayableBar & { rebuilt_at: number | null };

/** Initials good enough to serve, with the names that fit them counted. */
export type PlayableInitials = { initials: string; well_known: number; total: number };

/** Rows per INSERT: well under D1's 2 MB a bound value, whatever the initials' length. */
const ROWS_PER_INSERT = 10_000;

export const PLAYABLE = {
  settings: (orm: Database) =>
    orm.select({ well_known_fame: playableSettings.well_known_fame, min_well_known: playableSettings.min_well_known, rebuilt_at: playableSettings.rebuilt_at }).from(playableSettings),
  /** How many initials are playable: their draw numbers run from 1 to this. */
  count: (orm: Database) => orm.select({ count: sql<number>`COALESCE(MAX(${playableInitials.draw_number}), 0)` }).from(playableInitials),
  byDrawNumbers: (orm: Database, drawNumbers: readonly number[]) =>
    orm
      .select({ initials: playableInitials.initials, draw_number: playableInitials.draw_number })
      .from(playableInitials)
      .where(sql`${playableInitials.draw_number} IN (SELECT value FROM json_each(${JSON.stringify(drawNumbers)}))`),
};

/** The owner's settings row. */
export async function readPlayableSettings(db: D1Database): Promise<PlayableSettings> {
  const [settings] = await PLAYABLE.settings(database(db));
  if (!settings) throw new Error("playable_settings has no row: migration 0032 inserts it");
  return settings;
}

/**
 * Make `playable` the playable initials, numbered 1 to their count, and note the rebuild, all in one transaction: a
 * draw never sees half of them. Settings the owner changed meanwhile still ask for theirs.
 */
export async function replacePlayableInitials(db: D1Database, playable: readonly PlayableInitials[], builtBy: PlayableBar, now: number): Promise<void> {
  const orm = database(db);
  const inserts = chunk(playable, ROWS_PER_INSERT).map((rows, part) => insertNumbered(orm, rows, part * ROWS_PER_INSERT));
  const noteRebuilt = orm
    .update(playableSettings)
    .set({ rebuilt_at: now })
    .where(and(eq(playableSettings.well_known_fame, builtBy.well_known_fame), eq(playableSettings.min_well_known, builtBy.min_well_known)));
  await orm.batch([orm.delete(playableInitials), ...inserts, noteRebuilt]);
}

/** Insert `rows` with the draw numbers after `numbered`, in list order. */
function insertNumbered(orm: Database, rows: readonly PlayableInitials[], numbered: number) {
  const numberedRows = orm
    .select({
      initials: sql<string>`value ->> 'initials'`.as("initials"),
      well_known: sql<number>`value ->> 'well_known'`.as("well_known"),
      total: sql<number>`value ->> 'total'`.as("total"),
      draw_number: sql<number>`${numbered} + key + 1`.as("draw_number"),
    })
    .from(sql`json_each(${JSON.stringify(rows)})`);
  return orm.insert(playableInitials).select(numberedRows);
}
