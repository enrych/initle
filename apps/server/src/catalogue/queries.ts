// Every catalogue query (packs and puzzles). Each is an index seek: test/scale.test.ts checks the plans at 600k titles.
// Some name their index (INDEXED BY, in `sql`: Drizzle has no word for it): the planner would otherwise pick
// puzzles_pack_popularity for them and walk a pack's playable range.
import { QueryBuilder, type SQL, alias, and, asc, eq, gte, inArray, isNull, lt, packs, puzzles, sql } from "@initle/db";
import type { Database } from "@initle/db/d1";

/** Values per IN list: D1 binds at most 100 per statement. */
export const IN_MAX = 90;
/** Below this many unused puzzles, the scheduled job warns: time to add puzzles. */
export const LOW_UNUSED = 60;

/** A puzzles row as the catalogue queries read it. */
const PUZZLE_COLUMNS = {
  id: puzzles.id,
  pack_id: puzzles.pack_id,
  answer: puzzles.answer,
  hint: puzzles.hint,
  aliases: puzzles.aliases,
  about: puzzles.about,
  seq: puzzles.seq,
};

export type PuzzleRow = { id: string; pack_id: string; answer: string; hint: string; aliases: string; about: string | null; seq: number | null };

/**
 * The same columns as plain SQL, for a FROM that names its index: Drizzle refuses a column whose table isn't a FROM
 * it knows, and that FROM is SQL. (Not `db.all(sql)` statements: Drizzle's D1 batch can't run those with parameters.)
 */
const PUZZLE_FIELDS = Object.fromEntries(Object.entries(PUZZLE_COLUMNS).map(([name, column]) => [name, sql`${column}`])) as { [K in keyof PuzzleRow]: SQL<PuzzleRow[K]> };
const puzzlesIndexedBy = (index: "puzzles_pack_seq" | "puzzles_unused") => sql`${puzzles} INDEXED BY ${sql.raw(index)}`;

/** Only titles at their pack's bar (packs.min_popularity) are drawn; the others are gaps, like deleted ones. */
const AT_BAR = sql`${puzzles.popularity} >= (SELECT ${packs.min_popularity} FROM ${packs} WHERE ${packs.id} = ${puzzles.pack_id})`;
/** A playable title of the pack being updated: numbered and at the bar (what packs.puzzle_count counts). */
const PLAYABLE_IN_PACK = sql`${puzzles.seq} IS NOT NULL AND ${puzzles.popularity} >= ${packs.min_popularity}`;
/** Not yet a Daily, and numbered: what puzzles_unused holds. */
const UNUSED = sql`${puzzles.daily_date} IS NULL AND ${puzzles.seq} IS NOT NULL`;

/** The titles `unnumbered` walks, by the name its plan shows. */
const titles = alias(puzzles, "p");

export const CATALOGUE = {
  /** The packs in picker order, with their counts and highest numbers. */
  packs: (orm: Database) =>
    orm
      .select({
        id: packs.id,
        name: packs.name,
        category: packs.category,
        description: packs.description,
        count: packs.puzzle_count,
        maxSeq: sql<number>`${packs.next_seq} - 1`,
      })
      .from(packs)
      .orderBy(packs.sort_order),
  byId: (orm: Database, id: string) => orm.select(PUZZLE_COLUMNS).from(puzzles).where(eq(puzzles.id, id)),
  byIds: (orm: Database, ids: readonly string[]) => orm.select(PUZZLE_COLUMNS).from(puzzles).where(inArray(puzzles.id, [...ids])),
  bySeqs: (orm: Database, pack: string, seqs: readonly number[]) =>
    orm
      .select(PUZZLE_FIELDS)
      .from(puzzlesIndexedBy("puzzles_pack_seq"))
      .where(and(eq(puzzles.pack_id, pack), inArray(puzzles.seq, [...seqs]), AT_BAR)),
  byDate: (orm: Database, date: string) => orm.select(PUZZLE_COLUMNS).from(puzzles).where(eq(puzzles.daily_date, date)),
  byDates: (orm: Database, dates: readonly string[]) =>
    orm
      .select({ ...PUZZLE_COLUMNS, daily_date: puzzles.daily_date })
      .from(puzzles)
      .where(inArray(puzzles.daily_date, [...dates])),
  /** The id of the Daily of a date. */
  idByDate: (orm: Database, date: string) => orm.select({ id: puzzles.id }).from(puzzles).where(eq(puzzles.daily_date, date)),
  /** Which of these numbers of a pack are unused puzzles (the Daily pick's probes). */
  unusedBySeqs: (orm: Database, pack: string, seqs: readonly number[]) =>
    orm
      .select(PUZZLE_FIELDS)
      .from(puzzlesIndexedBy("puzzles_unused"))
      .where(and(eq(puzzles.pack_id, pack), inArray(puzzles.seq, [...seqs]), isNull(puzzles.daily_date), AT_BAR)),
  /** The first unused puzzle of a pack from a number on, and (wrapping round) the first one before it: a list of 0 or 1. */
  unusedFrom: (orm: Database, pack: string, at: number) =>
    orm
      .select(PUZZLE_FIELDS)
      .from(puzzlesIndexedBy("puzzles_unused"))
      .where(and(eq(puzzles.pack_id, pack), isNull(puzzles.daily_date), gte(puzzles.seq, at), AT_BAR))
      .orderBy(asc(puzzles.seq))
      .limit(1),
  unusedBefore: (orm: Database, pack: string, at: number) =>
    orm
      .select(PUZZLE_FIELDS)
      .from(puzzlesIndexedBy("puzzles_unused"))
      .where(and(eq(puzzles.pack_id, pack), isNull(puzzles.daily_date), lt(puzzles.seq, at), AT_BAR))
      .orderBy(asc(puzzles.seq))
      .limit(1),
  /** UNIQUE daily_date and this guard make one winner per date. */
  setDaily: (orm: Database, date: string, id: string) =>
    orm
      .update(puzzles)
      .set({ daily_date: date })
      .where(and(eq(puzzles.id, id), isNull(puzzles.daily_date), sql`NOT EXISTS ${new QueryBuilder().select({ one: sql`1` }).from(puzzles).where(eq(puzzles.daily_date, date))}`)),
  /** Unused playable puzzles, counted up to LOW_UNUSED only. */
  unusedLeft: (orm: Database) =>
    orm.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${puzzlesIndexedBy("puzzles_unused")} WHERE ${UNUSED} AND ${AT_BAR} LIMIT ${LOW_UNUSED})`),
  /** Titles whose initials are still to compute ('': inserted without them, or their answer changed), but `skipped`. */
  initialsMissing: (orm: Database, limit: number, skipped: readonly string[]) =>
    orm
      .select({ id: puzzles.id, answer: puzzles.answer })
      .from(puzzles)
      .where(and(eq(puzzles.initials, ""), sql`${puzzles.id} NOT IN (SELECT value FROM json_each(${JSON.stringify(skipped)}))`))
      .limit(limit),
  /** Sets them from a list of {id, answer, initials}, unless the answer changed meanwhile: one statement, a JSON list. */
  setInitials: (orm: Database, titles: readonly { id: string; answer: string; initials: string }[]) =>
    orm
      .update(puzzles)
      .set({ initials: sql`j.value ->> 'initials'` })
      .from(sql`json_each(${JSON.stringify(titles)}) AS j`)
      .where(and(sql`${puzzles.id} = j.value ->> 'id'`, sql`${puzzles.answer} = j.value ->> 'answer'`)),
  /** Titles at their pack's bar with no number yet (the bar was lowered), in random order: a seek per pack. */
  unnumbered: (orm: Database, limit: number) =>
    orm.all<{ id: string; pack_id: string }>(
      sql`SELECT ${titles.id}, ${titles.pack_id} FROM ${packs} CROSS JOIN ${puzzles} ${titles} INDEXED BY puzzles_pack_popularity
            ON ${titles.pack_id} = ${packs.id} AND ${titles.seq} IS NULL AND ${titles.popularity} >= ${packs.min_popularity}
          ORDER BY random() LIMIT ${limit}`,
    ),
  /**
   * Numbers these titles of a pack, in list order, from its next_seq on. Each is found by id: the unary + keeps the
   * planner off the (pack_id, seq) index, which would walk every unnumbered title of the pack per id.
   */
  numberIds: (orm: Database, pack: string, ids: readonly string[]) =>
    orm
      .update(puzzles)
      .set({ seq: sql`(SELECT ${packs.next_seq} FROM ${packs} WHERE ${packs.id} = ${pack}) + j.key` })
      .from(sql`json_each(${JSON.stringify(ids)}) AS j`)
      .where(and(sql`${puzzles.id} = j.value`, sql`+${puzzles.pack_id} = ${pack}`, sql`+${puzzles.seq} IS NULL`)),
  /** Then moves the pack's next_seq past them and counts its playable titles again. */
  numberedCount: (orm: Database, pack: string, ids: readonly string[]) =>
    orm
      .update(packs)
      .set({
        next_seq: sql`${packs.next_seq} + ${ids.length}`,
        puzzle_count: sql`(SELECT COUNT(*) FROM ${puzzles} WHERE ${puzzles.pack_id} = ${pack} AND ${PLAYABLE_IN_PACK})`,
      })
      .where(eq(packs.id, pack)),
};
