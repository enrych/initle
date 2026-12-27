// A game's initials: drawn at random from the playable ones, for a room's rounds and Solo.
import { type RandomSource, cryptoRandom } from "@initle/core";
import { type Database, database } from "@initle/db/d1";
import { PLAYABLE } from "./playable-initials-repo";

/**
 * A draw of playable initials: exactly as many as asked for. `not-ready`: fewer are playable (the index isn't
 * imported, or its playable initials aren't built), so there is no game to start; the caller says so instead of failing.
 */
export type InitialsDraw = { result: "drawn"; initials: string[] } | { result: "not-ready" };

/** A rebuild replaces every playable initials between a draw's two reads at most once a year: one more draw settles it. */
const DRAW_ATTEMPTS = 2;

/**
 * `count` different playable initials in the order drawn, each equally likely. The playable initials are numbered 1
 * to their count, so a draw is that many random numbers and reads only their rows.
 */
export async function drawInitials(db: D1Database, count: number, random: RandomSource = cryptoRandom): Promise<InitialsDraw> {
  const orm = database(db);
  for (let attempt = 0; attempt < DRAW_ATTEMPTS; attempt++) {
    const [playable] = await PLAYABLE.count(orm);
    if (playable!.count < count) break;
    const initials = await findInitialsAt(orm, drawNumbersUpTo(playable!.count, count, random));
    if (initials.length === count) return { result: "drawn", initials };
  }
  return { result: "not-ready" };
}

/** The initials at these draw numbers, in their order; fewer when a rebuild took a number's row away meanwhile. */
async function findInitialsAt(orm: Database, drawNumbers: readonly number[]): Promise<string[]> {
  const drawn = await PLAYABLE.byDrawNumbers(orm, drawNumbers);
  const initialsByDrawNumber = new Map(drawn.map((row) => [row.draw_number, row.initials]));
  return drawNumbers.flatMap((drawNumber) => initialsByDrawNumber.get(drawNumber) ?? []);
}

/** `count` different random numbers from 1 to `highest` (at least `count`), in the order drawn. */
function drawNumbersUpTo(highest: number, count: number, random: RandomSource): number[] {
  const drawNumbers = new Set<number>();
  while (drawNumbers.size < count) drawNumbers.add(1 + Math.floor(random() * highest));
  return [...drawNumbers];
}
