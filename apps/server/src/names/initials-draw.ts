// A game's initials, drawn at random from the playable ones (game-settings.ts) as they are at the draw: a Daily's at
// its day's levels, and a room's rounds' and Solo's at the levels picked.
import { DIFFICULTY_LEVELS, type DifficultyLevel, NO_INITIALS_YET, type RandomSource, TOO_FEW_AT_LEVELS, cryptoRandom, dayDate, earliestDayInUse } from "@initle/core";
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

/** The letters initials are written with (core's initialsReadings()). */
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/**
 * The most letters drawn initials have: a draw reads every string up to it, 18,278 up to three letters and 475,254 up
 * to four. In production (January 2027) 130 initials of four letters or more have 5 well-known entities or more, all
 * but one fewer than 15; none is drawn.
 */
export const MAX_DRAWN_LETTERS = 3;

/**
 * `count` different playable initials at any of `levels` for a game started at `now`, in the order drawn, each equally
 * likely. Never a Daily's initials from the earliest date in use on: a game's reveal would show that Daily's entities
 * before it is played.
 *
 * The draw looks at every string up to MAX_DRAWN_LETTERS in a random order, each looked up by its text: in production
 * 1 in 4 is playable at some level and 1 in 86 is easy, where 1 in 147 initials ids is playable, and one-letter
 * initials are 26 of 664k ids.
 */
export async function drawInitials(db: D1Database, count: number, levels: readonly DifficultyLevel[], now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const bar = levelsPlayableBar(await loadGameSettings(orm), levels);
  const drawn = await ENTITY_QUERIES.playableNotDailyFrom(orm, shuffledInitials(random), bar, count, dayDate(earliestDayInUse(now)));
  if (drawn.length === count) return { result: "drawn", initials: drawn.map((row) => row.initials) };
  return levels.length === DIFFICULTY_LEVELS.length ? { result: "not-ready" } : { result: "too-few-at-levels" };
}

/** Every string of capital letters up to MAX_DRAWN_LETTERS, in a random order (a Fisher–Yates shuffle). */
function shuffledInitials(random: RandomSource): string[] {
  const texts = Array.from({ length: MAX_DRAWN_LETTERS }, (_, k) => stringsOfLength(k + 1)).flat();
  for (let place = texts.length - 1; place > 0; place--) {
    const pick = Math.floor(random() * (place + 1));
    [texts[place], texts[pick]] = [texts[pick]!, texts[place]!];
  }
  return texts;
}

function stringsOfLength(length: number): string[] {
  let strings = [""];
  for (let letter = 0; letter < length; letter++) strings = strings.flatMap((start) => ALPHABET.map((next) => start + next));
  return strings;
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
 * Initials of the date's levels never a Daily, or once every one has been, any of them. The strings are read as a
 * game's draw reads them: in production the easy day's are 1 in 86 of them, a hard day's (medium and hard) 1 in 19.
 */
async function drawDailyInitials(orm: Database, date: string, random: RandomSource) {
  const bar = dailyPlayableBarOn(await loadGameSettings(orm), date);
  const drawOrder = shuffledInitials(random);
  const [neverDaily] = await ENTITY_QUERIES.playableNeverDaily(orm, drawOrder, bar, 1);
  if (neverDaily) return neverDaily;
  const [any] = await ENTITY_QUERIES.playable(orm, drawOrder, bar, 1);
  return any ?? null;
}
