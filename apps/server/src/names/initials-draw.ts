// A game's initials, drawn at random from the playable ones (game-settings.ts) as they are at the draw: a Daily's, and
// a room's rounds' and Solo's, those with as many letters as picked.
import { type LettersRange, type RandomSource, cryptoRandom, dayDate, earliestDayInUse, lettersIn } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { ENTITY_QUERIES, initialsByIds, initialsByTexts } from "./entity-queries";
import { parseGameSettings, readGameSettings } from "./game-settings";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable (the names data isn't
 * imported, or the settings leave too few), so there is no game to start; the caller says so instead of failing.
 */
type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/** The letters initials are written with (core's initialsReadings()). */
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/**
 * How many initials ids a Daily's draw looks at. About 1 in 570 initials is playable on the full data (1,168 of
 * 663,934), so this many hold about 35: a draw reads only until it finds one. Where there are fewer initials than this,
 * a draw looks at all of them, in a random order. The ceiling: settings that leave fewer than about 100 playable
 * initials on the full data can leave a draw empty-handed, and DRAW_SIZE must grow.
 */
const DRAW_SIZE = 20_000;

/**
 * `count` different playable initials of `letters` for a game started at `now`, in the order drawn, each equally
 * likely. Never a Daily's initials from the earliest date in use on: a game's reveal would show that Daily's entities
 * before it is played.
 *
 * The draw looks at every string of those lengths in a random order, each looked up by its text: 1 in 16 is playable
 * on the full data (1,167 of 18,278 up to three letters), where 1 in 570 initials ids is, and one-letter initials are
 * 26 of 664k ids. On the full data a draw of one reads about as many rows as a Daily's draw, and of ten, fewer.
 */
export async function drawInitials(db: D1Database, count: number, letters: LettersRange, now: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  const settings = parseGameSettings(await readGameSettings(orm));
  const order = initialsByTexts(shuffledInitialsOf(letters, random));
  const drawn = await ENTITY_QUERIES.playableNotDailyFrom(orm, order, settings, count, dayDate(earliestDayInUse(now)));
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
  const drawn = await drawDailyInitials(orm, random);
  if (!drawn) return null;
  const [, [kept]] = await orm.batch([ENTITY_QUERIES.addDaily(orm, drawn.id, date), ENTITY_QUERIES.dailyInitialsOf(orm, date)]);
  return kept!.initials;
}

/**
 * Playable initials never a Daily, or once every one has been, any playable initials. "Every one" is as far as the draw
 * looks (DRAW_SIZE): once a few percent of playable initials are left unused, a draw may reuse initials while one it
 * didn't look at is still unused.
 */
async function drawDailyInitials(orm: Database, random: RandomSource) {
  const [settingRows, [highest]] = await orm.batch([readGameSettings(orm), ENTITY_QUERIES.highestInitialsId(orm)]);
  const settings = parseGameSettings(settingRows);
  const order = initialsByIds(drawIds(highest?.id ?? 0, random));
  const [neverDaily] = await ENTITY_QUERIES.playableNeverDaily(orm, order, settings, 1);
  if (neverDaily) return neverDaily;
  const [any] = await ENTITY_QUERIES.playable(orm, order, settings, 1);
  return any ?? null;
}

/** Up to DRAW_SIZE different numbers from 1 to `highest`, in a random order (a partial Fisher–Yates shuffle). */
function drawIds(highest: number, random: RandomSource): number[] {
  const size = Math.min(DRAW_SIZE, highest);
  const swapped = new Map<number, number>();
  const ids: number[] = [];
  for (let place = 0; place < size; place++) {
    const pick = place + Math.floor(random() * (highest - place));
    ids.push(swapped.get(pick) ?? pick + 1);
    swapped.set(pick, swapped.get(place) ?? place + 1);
  }
  return ids;
}
