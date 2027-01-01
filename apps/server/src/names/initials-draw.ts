// A game's initials, drawn at random from the playable ones (game-settings.ts) as they are at the draw: a Daily's from
// its day's pool, and a room's rounds' and Solo's, those with as many letters as picked.
import { type LettersRange, type RandomSource, cryptoRandom, dayDate, earliestDayInUse, lettersIn } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { ENTITY_QUERIES } from "./entity-queries";
import { dailyPoolOn, gamePlayableBar, parseGameSettings, readGameSettings } from "./game-settings";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable (the names data isn't
 * imported, or the settings leave too few), so there is no game to start; the caller says so instead of failing.
 */
type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/** The letters initials are written with (core's initialsReadings()). */
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/**
 * `count` different playable initials of `letters` for a game started at `now`, in the order drawn, each equally
 * likely. Never a Daily's initials from the earliest date in use on: a game's reveal would show that Daily's entities
 * before it is played.
 *
 * The draw looks at every string of those lengths in a random order, each looked up by its text: 1 in 16 is playable
 * on the full data (1,167 of 18,278 up to three letters), where 1 in 570 initials ids is, and one-letter initials are
 * 26 of 664k ids.
 */
export async function drawInitials(db: D1Database, count: number, letters: LettersRange, now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const bar = gamePlayableBar(parseGameSettings(await readGameSettings(orm)));
  const drawn = await ENTITY_QUERIES.playableNotDailyFrom(orm, shuffledInitialsOf(letters, random), bar, count, dayDate(earliestDayInUse(now)));
  if (drawn.length < count) return { result: "not-ready" };
  return { result: "drawn", initials: drawn.map((row) => row.initials) };
}

/** Every string of capital letters with as many letters as `letters` takes, in a random order (a Fisher–Yates shuffle). */
export function shuffledInitialsOf(letters: LettersRange, random: RandomSource): string[] {
  const texts = lettersIn(letters).flatMap(stringsOfLength);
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
 * Initials of the date's pool never a Daily, or once every one has been, any of the pool. The pool's strings are read
 * as a game's draw reads them: on the full data, the easy pool's are about 1 in 3 of its 702 strings, and the hard
 * pool's about 1 in 19 of its 18,252.
 */
async function drawDailyInitials(orm: Database, date: string, random: RandomSource) {
  const pool = dailyPoolOn(parseGameSettings(await readGameSettings(orm)), date);
  const drawOrder = shuffledInitialsOf(pool.letters, random);
  const [neverDaily] = await ENTITY_QUERIES.playableNeverDaily(orm, drawOrder, pool.playable, 1);
  if (neverDaily) return neverDaily;
  const [any] = await ENTITY_QUERIES.playable(orm, drawOrder, pool.playable, 1);
  return any ?? null;
}
