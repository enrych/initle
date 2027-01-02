// A game's initials, drawn at random from the playable ones (game-settings.ts) as they are at the draw: a Daily's at
// its day's levels, and a room's rounds' and Solo's at the levels picked.
import { DIFFICULTY_LEVELS, type DifficultyLevel, NO_INITIALS_YET, type RandomSource, TOO_FEW_AT_LEVELS, cryptoRandom, dayDate, earliestDayInUse, pick, pickDifferent } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";
import { dailyPlayableBarOn, levelsPlayableBar, loadGameSettings } from "./game-settings";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable at any level (the names
 * data isn't imported, or the settings leave too few), so there is no game to start; `too-few-at-levels`: fewer are at
 * the levels picked. The caller says so instead of failing.
 */
export type InitialsDraw = { result: "drawn"; initials: string[] } | { result: NotDrawnReason };
type NotDrawnReason = "not-ready" | "too-few-at-levels";

/** What a player is told for a draw that found too few. */
export const NOT_DRAWN_MESSAGES: Record<NotDrawnReason, string> = { "not-ready": NO_INITIALS_YET, "too-few-at-levels": TOO_FEW_AT_LEVELS };

/**
 * The most letters drawn initials have. In production (January 2027) 130 initials of four letters or more have 5
 * well-known entities or more, all but one fewer than 15; none is drawn.
 */
export const MAX_DRAWN_LETTERS = 3;

/**
 * `count` different playable initials at any of `levels` for a game started at `now`, in the order drawn, each equally
 * likely. Never a Daily's initials from the earliest date in use on: a game's reveal would show that Daily's entities
 * before it is played.
 *
 * The draw reads every initials playable at the levels, off their stored counts: in production about 4,500 at every
 * level, 212 easy.
 */
export async function drawInitials(db: D1Database, count: number, levels: readonly DifficultyLevel[], now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const bar = levelsPlayableBar(await loadGameSettings(orm), levels);
  const playable = await ENTITY_QUERIES.playableNotDailyFrom(orm, bar, MAX_DRAWN_LETTERS, dayDate(earliestDayInUse(now)));
  if (playable.length < count) return levels.length === DIFFICULTY_LEVELS.length ? { result: "not-ready" } : { result: "too-few-at-levels" };
  return { result: "drawn", initials: pickDifferent(playable, count, random).map((row) => row.initials) };
}

/**
 * The Daily's initials of `date`: drawn the first time the date is asked for, and kept. Null when none is playable.
 * Two draws of one date at once keep the first written, and both read it back.
 */
export async function findOrDrawDaily(db: D1Database, date: string, random: RandomSource = cryptoRandom): Promise<string | null> {
  const orm = database(db);
  const [daily] = await ENTITY_QUERIES.dailyInitialsOf(orm, date);
  if (daily) return daily.initials;
  const drawn = await drawDailyInitials(orm, date, random);
  if (!drawn) return null;
  const [, [kept]] = await orm.batch([ENTITY_QUERIES.addDaily(orm, drawn.id, date), ENTITY_QUERIES.dailyInitialsOf(orm, date)]);
  return kept!.initials;
}

/**
 * Initials of the date's levels never a Daily, or once every one has been, any of them. Each read as a game's draw
 * reads them: in production the easy day's are 212, a hard day's (medium and hard) about 1,000.
 */
async function drawDailyInitials(orm: Database, date: string, random: RandomSource) {
  const bar = dailyPlayableBarOn(await loadGameSettings(orm), date);
  const neverDaily = await ENTITY_QUERIES.playableNeverDaily(orm, bar, MAX_DRAWN_LETTERS);
  if (neverDaily.length > 0) return pick(neverDaily, random);
  const any = await ENTITY_QUERIES.playable(orm, bar, MAX_DRAWN_LETTERS);
  return any.length > 0 ? pick(any, random) : null;
}
