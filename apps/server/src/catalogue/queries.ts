// Every catalogue query (packs and puzzles). Each is an index seek: test/scale.test.ts checks the plans at 600k titles.
import { placeholders } from "../platform/sql";

/** Values per IN list: D1 binds at most 100 per statement. */
export const IN_MAX = 90;
/** Below this many unused puzzles, the scheduled job warns: time to add puzzles. */
export const LOW_UNUSED = 60;

const COLS = "id, pack_id, answer, hint, aliases, about, seq";

/** A title at its pack's bar: `title` prefixes its columns, `bar` is the pack's min_popularity. */
const atBar = (title: string, bar: string) => `${title}popularity >= ${bar}`;
/** Only titles at their pack's bar are drawn; the others are gaps, like deleted ones. */
const AT_BAR = atBar("", "(SELECT min_popularity FROM packs WHERE id = puzzles.pack_id)");
/** A playable title of `packs`: numbered and at the bar (what packs.puzzle_count counts). */
const PLAYABLE_IN_PACK = `seq IS NOT NULL AND ${atBar("", "packs.min_popularity")}`;

export const SQL = {
  /** The packs in picker order, with their counts and highest numbers. */
  packs: "SELECT id, name, category, description, puzzle_count AS count, next_seq - 1 AS max_seq FROM packs ORDER BY sort_order",
  byId: `SELECT ${COLS} FROM puzzles WHERE id = ?`,
  byIds: (n: number) => `SELECT ${COLS} FROM puzzles WHERE id IN (${placeholders(n)})`,
  bySeqs: (n: number) => `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_pack_seq WHERE pack_id = ? AND seq IN (${placeholders(n)}) AND ${AT_BAR}`,
  byDate: `SELECT ${COLS} FROM puzzles WHERE daily_date = ?`,
  byDates: (n: number) => `SELECT ${COLS}, daily_date FROM puzzles WHERE daily_date IN (${placeholders(n)})`,
  /** The id of the Daily of a date. */
  idByDate: "SELECT id FROM puzzles WHERE daily_date = ?",
  /** Which of these numbers of a pack are unused puzzles (the Daily pick's probes). */
  unusedBySeqs: (n: number) => `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ? AND seq IN (${placeholders(n)}) AND daily_date IS NULL AND ${AT_BAR}`,
  /** The first unused puzzle of a pack from a number on, and (wrapping round) the first one before it. */
  unusedFrom: `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ?1 AND daily_date IS NULL AND seq >= ?2 AND ${AT_BAR} ORDER BY seq LIMIT 1`,
  unusedBefore: `SELECT ${COLS} FROM puzzles INDEXED BY puzzles_unused WHERE pack_id = ?1 AND daily_date IS NULL AND seq < ?2 AND ${AT_BAR} ORDER BY seq LIMIT 1`,
  /** UNIQUE daily_date and this guard make one winner per date. */
  setDaily: "UPDATE puzzles SET daily_date = ?1 WHERE id = ?2 AND daily_date IS NULL AND NOT EXISTS (SELECT 1 FROM puzzles WHERE daily_date = ?1)",
  /** Unused playable puzzles, counted up to LOW_UNUSED only. */
  unusedLeft: `SELECT COUNT(*) AS n FROM (SELECT 1 FROM puzzles INDEXED BY puzzles_unused WHERE daily_date IS NULL AND seq IS NOT NULL AND ${AT_BAR} LIMIT ${LOW_UNUSED})`,
  /** Titles whose initials are still to compute ('': inserted without them, or their answer changed). */
  initialsMissing: "SELECT id, answer FROM puzzles WHERE initials = '' AND id NOT IN (SELECT value FROM json_each(?2)) LIMIT ?1",
  /** Sets them from a JSON list of {id, answer, initials}, unless the answer changed meanwhile. */
  setInitials:
    "UPDATE puzzles SET initials = j.value ->> 'initials' FROM json_each(?) AS j WHERE puzzles.id = j.value ->> 'id' AND puzzles.answer = j.value ->> 'answer'",
  /** Titles at their pack's bar with no number yet (the bar was lowered), in random order: a seek per pack. */
  unnumbered: `SELECT p.id, p.pack_id FROM packs CROSS JOIN puzzles p INDEXED BY puzzles_pack_popularity ON p.pack_id = packs.id AND p.seq IS NULL AND ${atBar("p.", "packs.min_popularity")}
    ORDER BY random() LIMIT ?`,
  /**
   * Numbers these titles of a pack (a JSON list of ids), in list order, from its next_seq on. Each is found by id: the
   * unary + keeps the planner off the (pack_id, seq) index, which would walk every unnumbered title of the pack per id.
   */
  numberIds: `UPDATE puzzles SET seq = (SELECT next_seq FROM packs WHERE id = ?1) + j.key FROM json_each(?2) AS j
    WHERE puzzles.id = j.value AND +puzzles.pack_id = ?1 AND +puzzles.seq IS NULL`,
  /** Then moves the pack's next_seq past them and counts its playable titles again. */
  numberedCount: `UPDATE packs SET next_seq = next_seq + json_array_length(?2),
    puzzle_count = (SELECT COUNT(*) FROM puzzles WHERE pack_id = ?1 AND ${PLAYABLE_IN_PACK}) WHERE id = ?1`,
};
